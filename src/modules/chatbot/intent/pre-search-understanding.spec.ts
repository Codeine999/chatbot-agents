import { AiIntentClassifierService } from './ai-intent-classifier.service';
import type { UsersAiProviderService } from '../../ai/users-ai-provider.service';
import type { AiBudgetService } from '../../usage/rate-limit/ai-budget.service';
import { InsufficientCreditException } from '../../usage/credit-point/insufficient-credit.exception';
import { PendingAiUsageError } from '../../usage/billing/pending-ai-usage.error';
import type { AiGenerateRequest } from '../../../ai-provider/types/ai-provider.types';
import type { ChatContextMessage } from '../../../shared/contracts/chat.types';
import {
  PRE_SEARCH_UNDERSTANDING_SYSTEM_INSTRUCTION,
  preSearchUnderstandingPrompt,
} from './pre-search-understanding.prompt';

const history: ChatContextMessage[] = [
  {
    role: 'user',
    text: 'รถไปภูเก็ตมีรอบไหนบ้าง',
    source: 'USER',
    createdAt: 1,
  },
  { role: 'assistant', text: 'รอบเช้า 08.00 ค่ะ', source: 'AI', createdAt: 2 },
];

const reply = (body: unknown, finishReason: 'stop' | 'length' = 'stop') => ({
  text: typeof body === 'string' ? body : JSON.stringify(body),
  finishReason,
});

const output = (over: Record<string, unknown> = {}) => ({
  classification: 'BUSINESS',
  confidence: 0.9,
  standaloneQuery: 'ค่าโดยสารรถกรุงเทพไปภูเก็ตเท่าไหร่',
  ambiguousReference: false,
  ...over,
});

function make(tryConsume = true) {
  const generate = jest.fn<Promise<unknown>, [AiGenerateRequest, unknown]>();
  const budget = {
    tryConsume: jest.fn().mockResolvedValue(tryConsume),
  } as unknown as AiBudgetService;
  const classifier = new AiIntentClassifierService(budget, {
    generate,
  } as unknown as UsersAiProviderService);
  const call = (
    context: Parameters<
      AiIntentClassifierService['understandBeforeSearch']
    >[1] = {
      userId: 'u1',
      turnId: 't1',
      recentMessages: history,
    },
  ) => classifier.understandBeforeSearch('ราคา', context);
  const requestOf = (index = 0) => generate.mock.calls[index][0];
  return { classifier, generate, budget, call, requestOf };
}

describe('AiIntentClassifierService.understandBeforeSearch', () => {
  afterEach(() => jest.useRealTimers());

  it('rewrites a follow-up from the history and classifies it in one call', async () => {
    const { generate, call, requestOf } = make();
    generate.mockResolvedValue(reply(output()));

    const result = await call();

    expect(result).toEqual({
      status: 'OK',
      understanding: {
        classification: 'BUSINESS',
        confidence: 0.9,
        standaloneQuery: 'ค่าโดยสารรถกรุงเทพไปภูเก็ตเท่าไหร่',
        ambiguousReference: false,
      },
    });
    expect(generate).toHaveBeenCalledTimes(1);
    const request = requestOf();
    expect(request.systemInstruction).toBe(
      PRE_SEARCH_UNDERSTANDING_SYSTEM_INSTRUCTION,
    );
    // The history travels as chat turns, the latest message last.
    expect(request.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
    ]);
    expect(request.messages.at(-1)?.text).toContain('"ราคา"');
  });

  it('is a bounded single attempt: 6s timeout, room for reasoning tokens, JSON schema', async () => {
    const { generate, call, requestOf } = make();
    generate.mockResolvedValue(reply(output()));

    await call();

    expect(requestOf()).toMatchObject({
      timeoutMs: 6000,
      maxOutputTokens: 600,
      reasoningEffort: 'low',
      temperature: 0,
    });
    expect(requestOf().responseJsonSchema).toMatchObject({
      additionalProperties: false,
    });
  });

  it('sends only whether staff are awaited, so a retry has the same billing key', async () => {
    const { generate, call, requestOf } = make();
    generate.mockResolvedValue(reply(output()));

    await call({
      userId: 'u1',
      turnId: 't1',
      recentMessages: history,
      roomState: {
        waitingForStaff: true,
        waitingSinceMinutes: 7,
        lastAssistantAct: 'FALLBACK',
        adminRecentlyReplied: true,
      },
    });
    await call({
      userId: 'u1',
      turnId: 't1',
      recentMessages: history,
      roomState: { waitingForStaff: true, waitingSinceMinutes: 19 },
    });

    const first = requestOf(0);
    expect(first.messages.at(-1)?.text).toContain('"waitingForStaff":true');
    expect(first.messages.at(-1)?.text).not.toMatch(
      /waitingSinceMinutes|lastAssistantAct|adminRecentlyReplied/,
    );
    expect(requestOf(1)).toEqual(first);
  });

  it('has no room state at all for a normal open room', async () => {
    const { generate, call, requestOf } = make();
    generate.mockResolvedValue(reply(output()));

    await call();

    expect(requestOf().messages.at(-1)?.text).not.toContain('Room state');
  });

  it('keeps a shop phone number inside the rewrite instead of rejecting it', async () => {
    const { generate, call } = make();
    generate.mockResolvedValue(
      reply(output({ standaloneQuery: 'เบอร์ 1490 จองตั๋วได้ไหม' })),
    );

    expect(await call()).toMatchObject({
      status: 'OK',
      understanding: { standaloneQuery: 'เบอร์ 1490 จองตั๋วได้ไหม' },
    });
  });

  it.each([
    ['not JSON', reply('ภูเก็ตราคา'), 'PARSE'],
    ['a key outside the schema', reply(output({ reason: 'x' })), 'PARSE'],
    ['a confidence above 1', reply(output({ confidence: 4 })), 'PARSE'],
    ['a cut-off reply', reply(output(), 'length'), 'LENGTH'],
    ['an empty query', reply(output({ standaloneQuery: '   ' })), 'EMPTY'],
    [
      'a query too long to be a search',
      reply(output({ standaloneQuery: 'ก'.repeat(301) })),
      'TOO_LONG',
    ],
  ])('is FAILED, not an error, for %s', async (_name, response, reason) => {
    const { generate, call } = make();
    generate.mockResolvedValue(response);

    expect(await call()).toEqual({ status: 'FAILED', reason });
  });

  it('fails without a call when the AI budget is spent', async () => {
    const { generate, call } = make(false);

    expect(await call()).toEqual({ status: 'FAILED', reason: 'BUDGET' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('reports a provider error as FAILED so the search runs on the customer text', async () => {
    const { generate, call } = make();
    generate.mockRejectedValue(new Error('502'));

    expect(await call()).toEqual({ status: 'FAILED', reason: 'PROVIDER' });
  });

  it('reports a call that ran as long as its timeout as TIMEOUT', async () => {
    jest.useFakeTimers({ now: 0 });
    const { generate, call } = make();
    generate.mockImplementation(() => {
      jest.setSystemTime(6000);
      return Promise.reject(new Error('timed out'));
    });

    expect(await call()).toEqual({ status: 'FAILED', reason: 'TIMEOUT' });
  });

  it('never swallows an unfunded wallet or a pending charge', async () => {
    const { generate, call } = make();

    generate.mockRejectedValueOnce(new InsufficientCreditException());
    await expect(call()).rejects.toBeInstanceOf(InsufficientCreditException);

    generate.mockRejectedValueOnce(new PendingAiUsageError());
    await expect(call()).rejects.toBeInstanceOf(PendingAiUsageError);
  });
});

describe('preSearchUnderstandingPrompt', () => {
  it('carries the message as JSON data and nothing derived from the clock', () => {
    const text = preSearchUnderstandingPrompt(
      'ราคา "ด่วน"',
      'ร้านรถทัวร์',
      true,
    );

    expect(text).toBe(
      'Assistant and business description: "ร้านรถทัวร์"\n' +
        'Room state: {"waitingForStaff":true}\n' +
        'Customer message: "ราคา \\"ด่วน\\""',
    );
  });

  it('is only the message when there is no description and nobody waits', () => {
    expect(preSearchUnderstandingPrompt('ราคา')).toBe(
      'Customer message: "ราคา"',
    );
  });
});
