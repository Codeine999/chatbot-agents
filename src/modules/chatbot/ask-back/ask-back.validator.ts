import type {
  AskBackPayload,
  ChatContextMessage,
  KnowledgeItem,
} from '../../../shared/contracts/chat.types';
import { isAskGuide } from '../../../shared/knowledge/knowledge-routing.constants';
import { normalizeText } from '../../../utils/text.utils';
import { promisesStaff } from '../answer/clarify/clarify-prompt';
import { DEFAULT_ASK_BACK_MAX_ATTEMPTS } from './ask-back-mode';

export const ASK_BACK_MAX_QUESTION_CHARS = 200;
export const ASK_BACK_MAX_MISSING = 3;
export const ASK_BACK_MAX_MISSING_CHARS = 40;
export const ASK_BACK_MIN_OPTIONS = 2;
export const ASK_BACK_MAX_OPTIONS = 4;
export const ASK_BACK_MAX_OPTION_CHARS = 60;

export type AskBackValidationResult =
  | Readonly<{
      ok: true;
      text: string;
      question: string;
      missing: readonly string[];
      options: readonly string[];
      evidenceIds: readonly string[];
      source: 'MODEL' | 'KB_GUIDE_RECOVERY';
      consecutiveClarifies: number;
    }>
  | Readonly<{
      ok: false;
      reason: 'CLARIFY_LIMIT' | 'ASK_BACK_INVALID';
      detail: string;
      consecutiveClarifies: number;
    }>;

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const TIME_PATTERN = /(?<!\d)(\d{1,2})[:.](\d{2})(?:\s*น\.?)?(?!\d)/gu;
const NUMBER_PATTERN = /\d+(?:[.,]\d+)*/gu;

/**
 * Counts consecutive clarifying assistant turns from the tail of `recentMessages`.
 * Replay-safe because `LoadContextService.appendTurn` deduplicates per `eventId`,
 * expires after 30 minutes, and resets automatically on any non-clarifying reply
 * or `CLEAR`.
 */
export function countConsecutiveClarifies(
  recentMessages: readonly ChatContextMessage[],
): number {
  let count = 0;
  for (let i = recentMessages.length - 1; i >= 0; i--) {
    const message = recentMessages[i];
    if (message.role === 'user') continue;
    if (message.role === 'assistant' && message.clarifying === true) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

export function normalizeThaiDigits(text: string): string {
  return text.replace(/[๐-๙]/gu, (digit) => {
    const index = THAI_DIGITS.indexOf(digit);
    return index >= 0 ? String(index) : digit;
  });
}

function canonicalTime(hourRaw: string, minuteRaw: string): string | null {
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Extracts normalized time tokens (`HH:MM`) and standalone number tokens.
 * Time formats such as `06:45`, `06.45`, `6.45 น.`, and `๐๖:๔๕` normalize to
 * the same canonical token `06:45` so valid schedule clarifications pass.
 */
export function extractNormalizedNumberTokens(text: string): string[] {
  const ascii = normalizeThaiDigits(text);
  const tokens: string[] = [];
  const withoutTimes = ascii.replace(
    TIME_PATTERN,
    (match, hour: string, minute: string) => {
      const time = canonicalTime(hour, minute);
      if (!time) return match;
      tokens.push(`TIME:${time}`);
      return ' ';
    },
  );
  for (const match of withoutTimes.matchAll(NUMBER_PATTERN)) {
    const raw = match[0].replace(/,/g, '');
    if (raw) tokens.push(`NUM:${raw}`);
  }
  return tokens;
}

function buildAllowedNumberSet(
  sourceItems: readonly KnowledgeItem[],
  currentMessage: string,
  recentMessages: readonly ChatContextMessage[],
): ReadonlySet<string> {
  const allowed = new Set<string>();
  const addText = (text: string | undefined) => {
    if (!text) return;
    for (const token of extractNormalizedNumberTokens(text)) {
      allowed.add(token);
    }
    // Also permit raw numeric values from source text when a corpus contains
    // a decimal (e.g. `3.50`) that could also be parsed as a time token.
    const ascii = normalizeThaiDigits(text);
    for (const match of ascii.matchAll(NUMBER_PATTERN)) {
      const raw = match[0].replace(/,/g, '');
      if (raw) allowed.add(`NUM:${raw}`);
    }
  };

  for (const item of sourceItems) {
    addText(item.title);
    addText(item.content);
    addText(item.answer);
    if (item.metadata?.meta) addText(JSON.stringify(item.metadata.meta));
  }
  addText(currentMessage);
  for (const message of recentMessages) {
    if (message.role === 'user') addText(message.text);
  }
  return allowed;
}

function hasOnlyGroundedNumbers(
  question: string,
  allowed: ReadonlySet<string>,
): boolean {
  const tokens = extractNormalizedNumberTokens(question);
  return tokens.every((token) => allowed.has(token));
}

function buildOptionsCorpus(sourceItems: readonly KnowledgeItem[]): string {
  const parts: string[] = [];
  for (const item of sourceItems) {
    if (item.title) parts.push(item.title);
    if (item.content) parts.push(item.content);
    if (item.answer) parts.push(item.answer);
    if (item.metadata?.meta) parts.push(JSON.stringify(item.metadata.meta));
  }
  return ` ${normalizeText(parts.join('\n'))} `;
}

/**
 * Choices may only come from the store's ask-back guide rows. The other rows are
 * whatever retrieval happened to return for a vague question, so listing their
 * names would offer the customer an arbitrary part of the catalog as the menu.
 * A choice must stand on its own in the guide (start, end, a space or
 * punctuation on both sides): a word that is only part of the guide's sentence,
 * such as "ต้นทาง" in "ระบุต้นทางและปลายทาง", is not a choice the store offered.
 * Fewer than two is not a choice and is not listed.
 */
function filterGroundedOptions(
  options: readonly string[],
  sourceItems: readonly KnowledgeItem[],
): string[] {
  if (!options.length) return [];
  const corpus = buildOptionsCorpus(sourceItems.filter(isAskGuide));
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of options) {
    const trimmed = raw.trim();
    if (!trimmed || Array.from(trimmed).length > ASK_BACK_MAX_OPTION_CHARS) {
      continue;
    }
    const normalized = normalizeText(trimmed);
    if (
      !normalized ||
      seen.has(normalized) ||
      !corpus.includes(` ${normalized} `)
    ) {
      continue;
    }
    seen.add(normalized);
    kept.push(trimmed);
    if (kept.length >= ASK_BACK_MAX_OPTIONS) break;
  }
  return kept.length >= ASK_BACK_MIN_OPTIONS ? kept : [];
}

function sanitizeMissing(missing: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of missing) {
    const trimmed = Array.from(raw.trim())
      .slice(0, ASK_BACK_MAX_MISSING_CHARS)
      .join('')
      .trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    kept.push(trimmed);
    if (kept.length >= ASK_BACK_MAX_MISSING) break;
  }
  return kept;
}

function formatAskBackText(
  question: string,
  options: readonly string[],
): string {
  if (!options.length) return question;
  const normalizedQuestion = normalizeText(question);
  const needsList = options.some(
    (option) => !normalizedQuestion.includes(normalizeText(option)),
  );
  if (!needsList) return question;
  const list = options
    .map((option, index) => `${index + 1}) ${option}`)
    .join('\n');
  return `${question}\n${list}`;
}

function pickSafeGuideRecovery(
  sourceItems: readonly KnowledgeItem[],
): { text: string; evidenceId: string } | null {
  for (const item of sourceItems) {
    if (!isAskGuide(item)) continue;
    const text = item.answer?.trim() ?? '';
    if (
      !text ||
      Array.from(text).length > ASK_BACK_MAX_QUESTION_CHARS ||
      promisesStaff(text)
    ) {
      continue;
    }
    return { text, evidenceId: `${item.source}:${item.id}` };
  }
  return null;
}

export function validateAskBack(params: {
  askBack: AskBackPayload;
  currentMessage: string;
  recentMessages: readonly ChatContextMessage[];
  maxAttempts?: number;
}): AskBackValidationResult {
  const {
    askBack,
    currentMessage,
    recentMessages,
    maxAttempts = DEFAULT_ASK_BACK_MAX_ATTEMPTS,
  } = params;
  const consecutiveClarifies = countConsecutiveClarifies(recentMessages);

  if (consecutiveClarifies >= maxAttempts) {
    return {
      ok: false,
      reason: 'CLARIFY_LIMIT',
      detail: `consecutive clarifies ${consecutiveClarifies} >= ${maxAttempts}`,
      consecutiveClarifies,
    };
  }

  const question = askBack.question.trim();
  const allowedNumbers = buildAllowedNumberSet(
    askBack.sourceItems,
    currentMessage,
    recentMessages,
  );

  let invalidDetail: string | null = null;
  if (!question) {
    invalidDetail = 'empty ask-back question';
  } else if (Array.from(question).length > ASK_BACK_MAX_QUESTION_CHARS) {
    invalidDetail = `question exceeds ${ASK_BACK_MAX_QUESTION_CHARS} chars`;
  } else if (promisesStaff(question)) {
    invalidDetail = 'question promises staff without handoff';
  } else if (!hasOnlyGroundedNumbers(question, allowedNumbers)) {
    invalidDetail = 'question contains ungrounded numbers';
  }

  if (!invalidDetail) {
    const missing = sanitizeMissing(askBack.missing);
    const options = filterGroundedOptions(askBack.options, askBack.sourceItems);
    return {
      ok: true,
      text: formatAskBackText(question, options),
      question,
      missing,
      options,
      evidenceIds: askBack.evidenceIds,
      source: 'MODEL',
      consecutiveClarifies,
    };
  }

  const recovery = pickSafeGuideRecovery(askBack.sourceItems);
  if (recovery) {
    return {
      ok: true,
      text: recovery.text,
      question: recovery.text,
      missing: [],
      options: [],
      evidenceIds: [recovery.evidenceId],
      source: 'KB_GUIDE_RECOVERY',
      consecutiveClarifies,
    };
  }

  return {
    ok: false,
    reason: 'ASK_BACK_INVALID',
    detail: invalidDetail,
    consecutiveClarifies,
  };
}
