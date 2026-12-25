import type { ChatTurn } from '../../../shared/contracts/channel-adapter';
import { normalizeText } from '../../../utils/text.utils';
import { DETECT_GREET } from '../../chatbot/intent/utils/detect-greet';
import { detectPhatic } from '../../chatbot/intent/utils/phatic';

const isSmallTalk = (text: string) =>
  DETECT_GREET.test(text.toLowerCase().replace(/\s+/gu, '')) ||
  detectPhatic(text) !== null;

/** The one text a group of messages is answered as. */
export function joinTurnTexts(texts: readonly string[]): {
  text: string;
  /** The separate messages to search one by one; absent for a single one. */
  questions?: string[];
} {
  const unique = new Map<string, string>();
  for (const raw of texts) {
    const text = raw.trim();
    // Punctuation-only messages ("??") normalise to nothing.
    const key = normalizeText(text) || text;
    if (text && !unique.has(key)) unique.set(key, text);
  }
  const all = [...unique.values()];
  const content = all.filter((text) => !isSmallTalk(text));
  if (!content.length) {
    const joined = all.join('\n');
    return { text: isSmallTalk(joined) ? joined : (all.at(-1) ?? '') };
  }
  return {
    text: content.join('\n'),
    ...(content.length > 1 ? { questions: content } : {}),
  };
}

type TextTurn = Extract<ChatTurn, { kind: 'text' }>;

/** A turn over several messages; with one message the turn is untouched. */
export function joinedTurn(turn: TextTurn, texts: readonly string[]): TextTurn {
  if (texts.length < 2) return turn;
  const { text, questions } = joinTurnTexts(texts);
  return {
    kind: 'text',
    contextUserText: text,
    request: {
      ...turn.request,
      text,
      ...(questions ? { questions } : {}),
      joinedMessages: texts.length,
    },
  };
}
