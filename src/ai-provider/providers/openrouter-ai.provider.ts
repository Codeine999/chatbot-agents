import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import OpenAI from 'openai';
import { z } from 'zod';
import type {
  ChatCompletionContentPart,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import {
  defaultAiMaxOutputTokens,
  DEFAULT_AI_REQUEST_TIMEOUT_MS,
} from '../utils/ai-provider.constants';
import {
  AI_REASONING_EFFORTS,
  type AiFinishReason,
  type AiGenerateResponse,
  type AiProviderGenerateRequest,
  type AiReasoningEffort,
  type AiTokenUsage,
} from '../types/ai-provider.types';
import { normalizeTokenUsage } from '../utils/token-usage.utils';
import type { AiProviderAdapter } from './ai-provider.interface';
import {
  isTransientProviderFailure,
  RetryableAiProviderException,
} from '../errors/ai-provider-error';

type OpenRouterResponsePayload = {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
      cache_write_tokens?: number;
    };
    completion_tokens?: number;
  };
};

@Injectable()
export class OpenRouterProvider implements AiProviderAdapter {
  readonly name = 'OPENROUTER' as const;
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly defaultReasoningEffort: AiReasoningEffort | undefined;
  private readonly promptCacheEnabled: boolean;

  constructor(private readonly configService: ConfigService) {
    // Applies only when the caller sets no effort. Unset keeps the model's
    // default reasoning.
    this.defaultReasoningEffort = z
      .enum(AI_REASONING_EFFORTS)
      .optional()
      .parse(
        configService.get<string>('OPEN_ROUTER_REASONING_EFFORT')?.trim() ||
          undefined,
      );
    // On unless switched off: a rejected cache request would fail every reply.
    this.promptCacheEnabled =
      z
        .enum(['on', 'off'])
        .default('on')
        .parse(
          configService.get<string>('OPEN_ROUTER_PROMPT_CACHE')?.trim() ||
            undefined,
        ) === 'on';
  }

  isConfigured(): boolean {
    return Boolean(this.configService.get<string>('OPEN_ROUTER_KEY')?.trim());
  }

  async generate(
    request: AiProviderGenerateRequest,
  ): Promise<AiGenerateResponse> {
    const apiKey = this.configService.get<string>('OPEN_ROUTER_KEY')?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableException(
        'OpenRouter API key is not configured',
      );
    }

    const baseUrl = (
      this.configService.get<string>('OPEN_ROUTER_BASE_URL') ??
      'https://openrouter.ai/api/v1'
    ).replace(/\/$/, '');

    try {
      const client = new OpenAI({
        apiKey,
        baseURL: baseUrl,
        timeout:
          request.timeoutMs ??
          Number(
            this.configService.get<string>('OPEN_ROUTER_REQUEST_TIMEOUT_MS') ??
              DEFAULT_AI_REQUEST_TIMEOUT_MS,
          ),
        maxRetries: 0,
      });

      const system = this.systemPrompt(request);
      const messages: ChatCompletionMessageParam[] = [
        ...system.messages,
        ...request.messages.map(
          (message) =>
            ({
              role: message.role,
              content: this.toContent(message),
            }) as ChatCompletionMessageParam,
        ),
      ];

      const body = {
        model: request.model,
        messages,
        ...(system.sessionId ? { session_id: system.sessionId } : {}),
        ...this.temperatureParam(request.model, request.temperature),
        max_tokens: request.maxOutputTokens ?? defaultAiMaxOutputTokens(),
        stream: false as const,
        ...this.reasoningParam(request.reasoningEffort),
        ...(request.responseJsonSchema
          ? {
              response_format: {
                type: 'json_schema' as const,
                json_schema: {
                  name: 'grounded_answer',
                  strict: true,
                  schema: request.responseJsonSchema,
                },
              },
              provider: { require_parameters: true },
            }
          : {}),
      };

      const payload: OpenRouterResponsePayload =
        await client.chat.completions.create(body);

      return {
        text: this.extractText(payload),
        provider: this.name,
        model: payload.model ?? request.model,
        usage: this.toUsage(payload),
        providerRequestId: payload.id,
        finishReason: this.toFinishReason(payload.choices?.[0]?.finish_reason),
      };
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      const apiError = error instanceof OpenAI.APIError ? error : undefined;
      const status: unknown = apiError?.status;
      const safeLabel = (value: unknown): string | undefined =>
        typeof value === 'string' && /^[a-zA-Z0-9_.:/-]{1,160}$/.test(value)
          ? value
          : undefined;
      const reason =
        error instanceof Error
          ? /no endpoints/i.test(error.message)
            ? 'NO_MATCHING_ENDPOINTS'
            : /(?:invalid|unknown|not found|not available).*model|model.*(?:invalid|not found|not available)/i.test(
                  error.message,
                )
              ? 'MODEL_UNAVAILABLE'
              : /credits|insufficient.*balance/i.test(error.message)
                ? 'INSUFFICIENT_PROVIDER_CREDITS'
                : /json_schema|response_format|structured output/i.test(
                      error.message,
                    )
                  ? 'STRUCTURED_OUTPUT_ERROR'
                  : 'UNCLASSIFIED'
          : 'UNCLASSIFIED';
      this.logger.error(
        `OpenRouter generation failed ${JSON.stringify({
          model: safeLabel(request.model),
          status: typeof status === 'number' ? status : undefined,
          code: safeLabel(apiError?.code),
          type: safeLabel(apiError?.type),
          param: safeLabel(apiError?.param),
          requestId: safeLabel(apiError?.requestID),
          errorName: safeLabel(error instanceof Error ? error.name : undefined),
          reason,
          structuredOutput: Boolean(request.responseJsonSchema),
          retryable:
            error instanceof OpenAI.APIConnectionError ||
            isTransientProviderFailure(error),
        })}`,
      );
      if (
        error instanceof OpenAI.APIConnectionError ||
        isTransientProviderFailure(error)
      ) {
        throw new RetryableAiProviderException(
          'OpenRouter generation temporarily failed',
        );
      }
      throw new BadGatewayException('OpenRouter generation failed');
    }
  }

  /**
   * OpenRouter caches Anthropic prompts only where the request marks them. The
   * system text is then split after its fixed start, which carries the 5-minute
   * breakpoint; the parts join back to the original string. Everything else is
   * sent as one string, with no `sessionId`.
   */
  private systemPrompt({
    model,
    systemInstruction: text,
    cacheableSystemPrefixLength: length,
  }: AiProviderGenerateRequest): {
    messages: ChatCompletionMessageParam[];
    sessionId?: string;
  } {
    if (!text) return { messages: [] };
    if (
      !this.promptCacheEnabled ||
      !/^anthropic\//i.test(model) ||
      length === undefined ||
      !Number.isInteger(length) ||
      length <= 0 ||
      length > text.length ||
      // Never cut a surrogate pair in half.
      (length < text.length && /[\uD800-\uDBFF]/.test(text[length - 1]))
    ) {
      return { messages: [{ role: 'system', content: text }] };
    }

    const fixed = {
      type: 'text' as const,
      text: text.slice(0, length),
      cache_control: { type: 'ephemeral' as const },
    };
    const rest = text.slice(length);
    return {
      messages: [
        {
          role: 'system',
          // The provider rejects an empty text part.
          content: rest ? [fixed, { type: 'text', text: rest }] : [fixed],
        },
      ],
      // Each provider has its own cache, and OpenRouter otherwise picks one
      // from text that differs on every call. Built from the model and the
      // fixed text only, so all rooms share it and no customer data is sent.
      sessionId: `prompt-cache:${createHash('sha256')
        .update(`${model}\n${fixed.text}`)
        .digest('hex')}`,
    };
  }

  private temperatureParam(
    model: string,
    temperature: number | undefined,
  ): { temperature?: number } {
    if (temperature === undefined) return {};
    // Allowlist: only families whose OpenRouter endpoints list `temperature`.
    // Sending it elsewhere with `require_parameters` makes OpenRouter answer
    // 404 NO_MATCHING_ENDPOINTS (GPT-6 and Claude 5.x do not accept it).
    if (!/^(?:google\/gemini|qwen\/)/i.test(model)) return {};
    return { temperature };
  }

  /** OpenRouter normalizes to stop | length | tool_calls | content_filter | error. */
  private toFinishReason(
    reason: string | null | undefined,
  ): AiFinishReason | undefined {
    if (reason === 'stop') return 'stop';
    if (reason === 'length') return 'length';
    return reason ? 'other' : undefined;
  }

  private reasoningParam(effort: AiReasoningEffort | undefined): {
    reasoning?: { effort: AiReasoningEffort };
  } {
    const resolved = effort ?? this.defaultReasoningEffort;
    return resolved ? { reasoning: { effort: resolved } } : {};
  }

  private toContent(
    message: AiProviderGenerateRequest['messages'][number],
  ): string | ChatCompletionContentPart[] {
    if (!message.images?.length) return message.text;

    return [
      { type: 'text', text: message.text },
      ...message.images.map((image) => ({
        type: 'image_url' as const,
        image_url: { url: `data:${image.mediaType};base64,${image.data}` },
      })),
    ];
  }

  private extractText(payload: OpenRouterResponsePayload): string {
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content.trim();
    if (!Array.isArray(content)) return '';
    return content
      .filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text!.trim())
      .filter(Boolean)
      .join('\n');
  }

  /** Prompt includes cached reads and writes; completion includes reasoning. */
  private toUsage(payload: OpenRouterResponsePayload): AiTokenUsage {
    return normalizeTokenUsage({
      promptTokens: payload.usage?.prompt_tokens,
      cachedInputTokens: payload.usage?.prompt_tokens_details?.cached_tokens,
      cacheWriteTokens:
        payload.usage?.prompt_tokens_details?.cache_write_tokens,
      outputTokens: payload.usage?.completion_tokens,
      cachedInPrompt: true,
      cacheWriteInPrompt: true,
    });
  }
}
