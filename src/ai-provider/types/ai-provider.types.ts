export const AI_PROVIDER_NAMES = [
  'GEMINI',
  // 'OPENAI',
  // 'ANTHROPIC',
  'OPENROUTER',
] as const;

export const AI_PROVIDER_SCOPES = ['USER', 'ADMIN'] as const;

export type AiProviderName = (typeof AI_PROVIDER_NAMES)[number];
export type AiProviderScope = (typeof AI_PROVIDER_SCOPES)[number];

export type AiProviderMessage = Readonly<{
  role: 'user' | 'assistant';
  text: string;
  images?: readonly AiProviderImage[];
}>;

export type AiProviderImage = Readonly<{
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  /** Raw image bytes encoded as base64, without a data-URL prefix. */
  data: string;
}>;

export const AI_REASONING_EFFORTS = ['low', 'medium', 'high'] as const;
export type AiReasoningEffort = (typeof AI_REASONING_EFFORTS)[number];

export type AiGenerateRequest = Readonly<{
  systemInstruction?: string;
  /**
   * How many characters (`String.length`) at the start of `systemInstruction`
   * are the same from call to call. An adapter may ask the provider to cache
   * that much; it never changes the text the model reads, and it is not part
   * of the billing key. Out of range is ignored.
   */
  cacheableSystemPrefixLength?: number;
  messages: readonly AiProviderMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  /**
   * How much the model may think before answering. Adapters map it where the
   * selected model supports it and ignore it otherwise. Reasoning tokens count
   * against maxOutputTokens and are billed as output.
   */
  reasoningEffort?: AiReasoningEffort;
  /** Native JSON schema where supported; all callers still validate output. */
  responseJsonSchema?: Readonly<Record<string, unknown>>;
  /**
   * Give up after this long, instead of the adapter's default timeout. The
   * provider service then makes a single attempt (no retry loop), so this is
   * also the longest the call can take; the caller decides what to do on
   * failure. Part of the request, so keep it constant per call site.
   */
  timeoutMs?: number;
}>;

export type AiProviderGenerateRequest = AiGenerateRequest &
  Readonly<{
    model: string;
  }>;

/**
 * Provider-neutral billable token usage.
 *
 * `inputTokens` is always the *non-cached* prompt tokens: providers that
 * report cached reads inside their prompt total (Gemini, OpenAI) have them
 * subtracted during normalization, so the four buckets never double-count.
 */
export type AiTokenUsage = Readonly<{
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}>;

export const EMPTY_AI_TOKEN_USAGE: AiTokenUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
};

/** Why the model stopped. `length`: the output hit maxOutputTokens and is cut off. */
export type AiFinishReason = 'stop' | 'length' | 'other';

export type AiGenerateResponse = Readonly<{
  text: string;
  provider: AiProviderName;
  model: string;
  /** Actual usage reported by the provider — the source of truth for billing. */
  usage: AiTokenUsage;
  providerRequestId?: string;
  /**
   * Absent when the adapter cannot tell, and on results replayed from before
   * this field existed: treat absent as "not known to be truncated".
   */
  finishReason?: AiFinishReason;
}>;

export type AiProviderRuntimeSetting = Readonly<{
  scope: AiProviderScope;
  provider: AiProviderName;
  model: string;
  updatedAt: string;
}>;

export type AiProviderCatalogItem = Readonly<{
  provider: AiProviderName;
  label: string;
  available: boolean;
  models: readonly string[];
}>;

export type AdminAiProviderRuntimeSetting = Readonly<{
  adminMemberId: string;
  role: 'dev' | 'owner' | 'admin';
  enabled: boolean;
  provider: AiProviderName;
  model: string;
  updatedAt: string;
}>;

export function isAiProviderName(value: unknown): value is AiProviderName {
  return (
    typeof value === 'string' &&
    AI_PROVIDER_NAMES.includes(value as AiProviderName)
  );
}

export function isAiProviderScope(value: unknown): value is AiProviderScope {
  return (
    typeof value === 'string' &&
    AI_PROVIDER_SCOPES.includes(value as AiProviderScope)
  );
}
