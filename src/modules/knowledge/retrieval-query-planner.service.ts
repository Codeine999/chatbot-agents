import { normalizeText, redactPii } from '../../utils/text.utils';
import type { ChatContextMessage } from '../../shared/contracts/chat.types';
import { CLARIFY_MESSAGE } from '../../shared/knowledge/knowledge-routing.constants';
import {
  AMBIGUOUS_CONTEXT,
  FOLLOW_UP,
  PRIVATE_CONTEXT,
  SOCIAL_MESSAGE,
  STANDALONE_QUESTION_MARKER,
} from './utils/follow-up-patterns';
import { catalogLexicon } from '../products/search/catalog-fields';

const MAX_HISTORY_MESSAGES = 6;
const MAX_CONTEXT_CHARACTERS = 160;

export type ResolveRetrievalQueryOptions = Readonly<{
  askBackEnabled?: boolean;
}>;

/** True when the last message in recent context is a clarifying bot question. */
export function hasOpenClarifyingAssistant(
  history: readonly ChatContextMessage[],
): boolean {
  const last = history.slice(-MAX_HISTORY_MESSAGES).at(-1);
  return (
    last?.role === 'assistant' &&
    (last.clarifying === true || last.text === CLARIFY_MESSAGE)
  );
}

// for combine data to complete question by load history and make
// question with history to complete question
export function resolveRetrievalQuery(
  input: string,
  history: readonly ChatContextMessage[],
  entityMarkers: readonly string[] = catalogLexicon(null).entityMarkers,
  options: ResolveRetrievalQueryOptions = {},
): { query: string; missingReference: boolean } {
  const recent = history.slice(-MAX_HISTORY_MESSAGES);
  const lastUser = [...recent]
    .reverse()
    .find((message) => message.role === 'user');
  const lastAssistant = recent.at(-1);
  const isClarifyingAssistant =
    lastAssistant?.role === 'assistant' &&
    (lastAssistant.clarifying === true ||
      lastAssistant.text === CLARIFY_MESSAGE);

  // A number after an assistant question is an answer in the current topic.
  if (/^\d+(?:[.,]\d+)?$/u.test(input)) {
    if (
      lastAssistant?.role === 'assistant' &&
      lastUser &&
      safeContext(lastUser.text)
    ) {
      return { query: `${lastUser.text}\n${input}`, missingReference: false };
    }
    return { query: input, missingReference: true };
  }

  // CLARIFY turns are kept in the existing three-turn context. A short reply
  // supplies the missing subject for the preceding question without new state.
  // The model words each clarifying question differently, so the turn carries
  // a flag; the fixed text still matches turns stored before the flag.
  if (
    isClarifyingAssistant &&
    lastUser &&
    FOLLOW_UP.test(lastUser.text) &&
    !FOLLOW_UP.test(input) &&
    !SOCIAL_MESSAGE.test(input) &&
    safeContext(input) &&
    safeContext(lastUser.text)
  ) {
    return { query: `${input}\n${lastUser.text}`, missingReference: false };
  }

  // Ask-Back multi-turn merge (only when ask-back is active): combine the
  // customer's answer with every preceding user message in the trailing
  // clarifying streak so 2-round ask-backs preserve the root question.
  if (
    options.askBackEnabled === true &&
    isClarifyingAssistant &&
    !FOLLOW_UP.test(input) &&
    !SOCIAL_MESSAGE.test(input) &&
    !STANDALONE_QUESTION_MARKER.test(input) &&
    safeContext(input)
  ) {
    const chain = collectClarifyChain(recent);
    if (chain.length > 0) {
      return {
        query: [input, ...chain].join('\n'),
        missingReference: false,
      };
    }
  }

  if (!FOLLOW_UP.test(input)) return { query: input, missingReference: false };

  // "<marker> <name>" pairs for this business, e.g. "รุ่น A" or "เส้นทาง กรุงเทพ".
  const markerPattern =
    entityMarkers.length > 0
      ? new RegExp(
          `(${entityMarkers.map(escapeRegExp).join('|')})\\s+([\\p{L}\\p{M}\\p{N}_-]+)`,
          'giu',
        )
      : undefined;
  const mentions = (text: string): { marker: string; name: string }[] =>
    markerPattern
      ? [...text.matchAll(markerPattern)].map((match) => ({
          marker: normalizeText(match[1]),
          name: normalizeText(match[2]),
        }))
      : [];

  const explicit = new Set(mentions(input).map((item) => item.name));
  if (explicit.size === 1) return { query: input, missingReference: false };
  if (explicit.size > 1) return { query: input, missingReference: true };

  // name -> the marker it was written with, so the rebuilt query keeps the
  // business's own wording ("รุ่น a", "เส้นทาง กรุงเทพ").
  const entities = new Map(
    recent.flatMap((message) =>
      mentions(message.text.slice(0, 1000)).map(
        (item) => [item.name, item.marker] as const,
      ),
    ),
  );
  if (entities.size > 1) return { query: input, missingReference: true };
  if (entities.size === 1) {
    const [[name, marker]] = entities;
    return {
      query: `${marker} ${name}\n${input}`,
      missingReference: false,
    };
  }

  if (
    !lastUser ||
    !safeContext(lastUser.text) ||
    FOLLOW_UP.test(lastUser.text)
  ) {
    return { query: input, missingReference: true };
  }
  return { query: `${lastUser.text}\n${input}`, missingReference: false };
}

function collectClarifyChain(recent: readonly ChatContextMessage[]): string[] {
  const collected: string[] = [];
  let index = recent.length - 1;
  while (index >= 1) {
    const assistant = recent[index];
    if (
      assistant.role !== 'assistant' ||
      (assistant.clarifying !== true && assistant.text !== CLARIFY_MESSAGE)
    ) {
      break;
    }
    const user = recent[index - 1];
    if (user.role !== 'user' || !safeContext(user.text)) {
      break;
    }
    collected.push(user.text.trim());
    index -= 2;
  }
  return collected;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function safeContext(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    Array.from(trimmed).length <= MAX_CONTEXT_CHARACTERS &&
    !SOCIAL_MESSAGE.test(trimmed) &&
    !AMBIGUOUS_CONTEXT.test(trimmed) &&
    !PRIVATE_CONTEXT.test(trimmed) &&
    redactPii(trimmed) === trimmed
  );
}
