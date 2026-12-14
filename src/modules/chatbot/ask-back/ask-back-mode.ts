import { z } from 'zod';

export const ASK_BACK_MODES = ['off', 'shadow', 'on'] as const;
export type AskBackMode = (typeof ASK_BACK_MODES)[number];

export const askBackModeSchema = z.enum(ASK_BACK_MODES);

/** Consecutive ask-backs allowed before handing off to staff. */
export const DEFAULT_ASK_BACK_MAX_ATTEMPTS = 2;

export function parseAskBackMode(value: unknown): AskBackMode {
  if (typeof value !== 'string') return 'off';
  const normalized = value.trim().toLowerCase();
  const parsed = askBackModeSchema.safeParse(normalized);
  return parsed.success ? parsed.data : 'off';
}

/**
 * Effective Ask-Back mode for one company/turn, set only in the database
 * (`aiSettings.askBackMode`, default `'off'`). A company without at least one
 * active `need_info` guide row is forced `'off'`.
 */
export function resolveAskBackMode(params: {
  companyMode?: AskBackMode | null;
  hasNeedInfoGuide: boolean;
}): AskBackMode {
  if (!params.hasNeedInfoGuide) return 'off';
  return params.companyMode ?? 'off';
}
