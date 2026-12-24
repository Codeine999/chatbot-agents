import { BadGatewayException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { OpenRouterProvider } from './openrouter-ai.provider';
import { RetryableAiProviderException } from '../errors/ai-provider-error';

jest.mock('openai', () => {
  const actual = jest.requireActual<typeof import('openai')>('openai');
  return {
    __esModule: true,
    default: Object.assign(jest.fn(), actual.default),
  };
});

describe('OpenRouterProvider', () => {
  const create = jest.fn<Promise<unknown>, [Record<string, unknown>]>();
  const schema = { type: 'object', properties: {} };
  let provider: OpenRouterProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    (OpenAI as unknown as jest.Mock).mockImplementation(() => ({
      chat: { completions: { create } },
    }));
    provider = new OpenRouterProvider(
      new ConfigService({ OPEN_ROUTER_KEY: 'test-key' }),
    );
    create.mockResolvedValue({
      id: 'generation-1',
      choices: [{ message: { content: ' {"decision":"ANSWER"} ' } }],
      usage: {
        prompt_tokens: 100,
        prompt_tokens_details: { cached_tokens: 20, cache_write_tokens: 10 },
        completion_tokens: 30,
      },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(['openai/gpt-6-luna', 'openai/gpt-6.1-sol', 'openai/gpt-5-mini'])(
    'keeps strict schema routing without unsupported sampling for %s',
    async (model) => {
      const response = await provider.generate({
        model,
        messages: [{ role: 'user', text: 'question' }],
        temperature: 0,
        maxOutputTokens: 700,
        responseJsonSchema: schema,
      });
      const body = create.mock.calls[0][0];
      expect(body).not.toHaveProperty('temperature');
      expect(body).not.toHaveProperty('max_completion_tokens');
      expect(body).toMatchObject({
        max_tokens: 700,
        provider: { require_parameters: true },
        response_format: {
          type: 'json_schema',
          json_schema: { strict: true, schema },
        },
      });
      expect(OpenAI).toHaveBeenCalledWith(
        expect.objectContaining({ maxRetries: 0 }),
      );
      expect(response).toMatchObject({
        providerRequestId: 'generation-1',
        usage: {
          inputTokens: 70,
          cachedInputTokens: 20,
          cacheWriteTokens: 10,
          outputTokens: 30,
        },
      });
    },
  );

  it('gives the client the request timeout, else the configured one, and never retries itself', async () => {
    await provider.generate({
      model: 'anthropic/claude-haiku-5.5',
      messages: [{ role: 'user', text: 'q' }],
      timeoutMs: 4000,
    });
    const client = OpenAI as unknown as jest.Mock<
      unknown,
      [{ timeout: number; maxRetries: number }]
    >;
    expect(client.mock.calls[0][0]).toMatchObject({
      timeout: 4000,
      maxRetries: 0,
    });

    await provider.generate({
      model: 'anthropic/claude-haiku-5.5',
      messages: [{ role: 'user', text: 'q' }],
    });
    expect(client.mock.calls[1][0].timeout).not.toBe(4000);
  });

  it('preserves temperature for other models and omits unrequested schema routing', async () => {
    await provider.generate({
      model: 'google/gemini-3.7-flash',
      messages: [{ role: 'user', text: 'question' }],
      temperature: 0,
    });
    expect(create.mock.calls[0][0]).toMatchObject({
      temperature: 0,
      max_tokens: 500,
    });
    expect(create.mock.calls[0][0]).not.toHaveProperty('provider');
  });

  it.each([
    [404, BadGatewayException],
    [429, RetryableAiProviderException],
    [503, RetryableAiProviderException],
  ])(
    'classifies status %i without retrying or relaxing schema',
    async (status, exception) => {
      create.mockRejectedValue(
        new OpenAI.APIError(
          status,
          { message: 'No endpoints found' },
          undefined,
          new Headers(),
        ),
      );
      await expect(
        provider.generate({
          model: 'openai/gpt-6-luna',
          messages: [{ role: 'user', text: 'question' }],
          responseJsonSchema: schema,
        }),
      ).rejects.toBeInstanceOf(exception);
      expect(create).toHaveBeenCalledTimes(1);
    },
  );
});

describe('OpenRouterProvider prompt caching', () => {
  const create = jest.fn<Promise<unknown>, [{ messages: unknown[] }]>();
  const fixed = 'กติกาของร้าน 🚌\n\n';
  const system = `${fixed}<ragContext>\n[]\n</ragContext>`;
  const plain = [
    { role: 'system', content: system },
    { role: 'user', content: 'q' },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    (OpenAI as unknown as jest.Mock).mockImplementation(() => ({
      chat: { completions: { create } },
    }));
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });
  });

  type SendOptions = { model?: string; length?: number; env?: string };

  async function send(options: SendOptions = {}) {
    await new OpenRouterProvider(
      new ConfigService({
        OPEN_ROUTER_KEY: 'test-key',
        OPEN_ROUTER_PROMPT_CACHE: options.env ?? '',
      }),
    ).generate({
      model: options.model ?? 'anthropic/claude-haiku-5.5',
      systemInstruction: system,
      ...(options.length === undefined
        ? {}
        : { cacheableSystemPrefixLength: options.length }),
      messages: [{ role: 'user', text: 'q' }],
    });
    return create.mock.calls.at(-1)![0];
  }

  it.each(['', 'on'])(
    'marks only the fixed start and keeps the text whole (switch "%s")',
    async (env) => {
      const body = await send({ length: fixed.length, env });
      const [message] = body.messages as Array<{
        role: string;
        content: Array<{ text: string; cache_control?: unknown }>;
      }>;

      expect(message.role).toBe('system');
      expect(message.content).toEqual([
        { type: 'text', text: fixed, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: system.slice(fixed.length) },
      ]);
      expect(message.content.map((part) => part.text).join('')).toBe(system);
    },
  );

  it('sends one marked part when the whole instruction is fixed', async () => {
    const body = await send({ length: system.length });
    expect(body.messages[0]).toEqual({
      role: 'system',
      content: [
        { type: 'text', text: system, cache_control: { type: 'ephemeral' } },
      ],
    });
  });

  it.each([
    ['the field is absent', {}],
    ['the switch is off', { length: fixed.length, env: 'off' }],
    [
      'the model is not from Anthropic',
      { length: fixed.length, model: 'google/gemini-3.8-flash' },
    ],
    ['the length is zero', { length: 0 }],
    ['the length is negative', { length: -1 }],
    ['the length is not a whole number', { length: 1.5 }],
    ['the length is not a number', { length: Number.NaN }],
    ['the length is past the end', { length: system.length + 1 }],
    [
      'the cut would split a surrogate pair',
      { length: system.indexOf('🚌') + 1 },
    ],
  ])('sends the plain string when %s', async (_, options: SendOptions) => {
    const body = await send(options);
    expect(body.messages).toEqual(plain);
    expect(body).not.toHaveProperty('session_id');
    expect(body).toEqual(await send({ model: options.model }));
  });

  describe('session_id', () => {
    const sessionId = async (
      options: {
        model?: string;
        fixedPart?: string;
        data?: string;
        message?: string;
      } = {},
    ) => {
      const fixedPart = options.fixedPart ?? fixed;
      await new OpenRouterProvider(
        new ConfigService({ OPEN_ROUTER_KEY: 'test-key' }),
      ).generate({
        model: options.model ?? 'anthropic/claude-haiku-5.5',
        systemInstruction: `${fixedPart}${options.data ?? 'evidence a'}`,
        cacheableSystemPrefixLength: fixedPart.length,
        messages: [{ role: 'user', text: options.message ?? 'question a' }],
      });
      return (create.mock.calls.at(-1)![0] as { session_id?: string })
        .session_id;
    };

    it('is the same whatever the evidence and messages are', async () => {
      const id = await sessionId();

      expect(id).toMatch(/^prompt-cache:[0-9a-f]{64}$/);
      await expect(
        sessionId({ data: 'evidence b', message: 'question b' }),
      ).resolves.toBe(id);
    });

    it('differs for another fixed part or model', async () => {
      const id = await sessionId();

      await expect(
        sessionId({ fixedPart: 'other rules\n\n' }),
      ).resolves.not.toBe(id);
      await expect(
        sessionId({ model: 'anthropic/claude-sonnet-5.5' }),
      ).resolves.not.toBe(id);
    });
  });

  it('refuses to start on an unknown switch value', () => {
    expect(
      () =>
        new OpenRouterProvider(
          new ConfigService({ OPEN_ROUTER_PROMPT_CACHE: 'false' }),
        ),
    ).toThrow();
  });
});
