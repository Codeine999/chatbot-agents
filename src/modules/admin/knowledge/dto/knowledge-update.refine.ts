import type { z } from 'zod';

type KeywordEdits = Readonly<{
  keywords?: unknown;
  addKeywords?: unknown;
  removeKeywords?: unknown;
}>;

/** `keywords` replaces the list, add/removeKeywords change it: never both. */
export function checkKeywordEdits(
  value: KeywordEdits,
  context: z.RefinementCtx,
): void {
  if (
    value.keywords !== undefined &&
    (value.addKeywords !== undefined || value.removeKeywords !== undefined)
  ) {
    context.addIssue({
      code: 'custom',
      path: ['keywords'],
      message:
        'Use either keywords to replace the list, or addKeywords/removeKeywords to change individual values',
    });
  }
}

/** A PATCH of a knowledge row must change something. */
export function checkUpdate(
  value: KeywordEdits & object,
  context: z.RefinementCtx,
): void {
  if (Object.keys(value).length === 0) {
    context.addIssue({
      code: 'custom',
      message: 'At least one field is required',
    });
  }
  checkKeywordEdits(value, context);
}
