import { z } from 'zod';
import type { AiProviderMessage } from '../../../../ai-provider/types/ai-provider.types';
import type { ChatContextMessage } from '../../../../shared/contracts/chat.types';
import type {
  ConversationLine,
  ConversationSpeaker,
} from '../../context/conversation-history.service';
import { redactBotReply, redactPii } from '../../../../utils/text.utils';

export const clarifyResponseSchema = z.object({
  reply: z.string().trim().min(1).max(1000),
  asksCustomer: z.boolean(),
  // Providers without schema support may leave it out; a reply that promises
  // staff is still caught by promisesStaff.
  needsStaff: z.boolean().default(false),
});

export type ClarifyReply = z.infer<typeof clarifyResponseSchema>;

export const CLARIFY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    asksCustomer: { type: 'boolean' },
    needsStaff: { type: 'boolean' },
  },
  required: ['reply', 'asksCustomer', 'needsStaff'],
  additionalProperties: false,
} as const;

const STAFF_PROMISE = /แอดมิน|เจ้าหน้าที่|พนักงาน/u;

/** The reply says staff will look, so someone must actually be told. */
export function promisesStaff(reply: string): boolean {
  return STAFF_PROMISE.test(reply.trim());
}

const SPEAKER_LABEL: Readonly<Record<ConversationSpeaker, string>> = {
  customer: 'ลูกค้า',
  bot: 'แชทบอท',
  admin: 'แอดมิน',
};

/**
 * One user message: the transcript with who said what, then the message to
 * answer. A transcript keeps admin replies and photos in order, which
 * alternating user/assistant turns cannot, and works with every provider.
 * Tag characters are escaped so customer text cannot close a section.
 */
export function buildClarifyMessages(
  history: readonly ConversationLine[],
  latest: string,
): AiProviderMessage[] {
  const transcript = history
    .map((line) => `${SPEAKER_LABEL[line.speaker]}: ${escapeTags(line.text)}`)
    .join('\n');

  return [
    {
      role: 'user',
      text: [
        `<history>\n${transcript || '(ไม่มีประวัติ)'}\n</history>`,
        `<latestMessage>\n${escapeTags(redactPii(latest))}\n</latestMessage>`,
      ].join('\n\n'),
    },
  ];
}

/** Redis context (preview, or a room without stored history) in the same shape. */
export function linesFromContext(
  messages: readonly ChatContextMessage[],
): ConversationLine[] {
  const customerText = messages
    .filter((message) => message.role === 'user')
    .map((message) => message.text)
    .join('\n');
  return messages.map((message) => ({
    speaker: message.role === 'user' ? 'customer' : 'bot',
    text:
      message.role === 'user'
        ? redactPii(message.text)
        : redactBotReply(message.text, customerText),
    at: message.createdAt,
  }));
}

/** Null when the output is not the agreed JSON: the caller falls back to the template. */
export function parseClarifyOutput(raw: string): ClarifyReply | null {
  try {
    const parsed = clarifyResponseSchema.safeParse(
      JSON.parse(
        raw
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, ''),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function escapeTags(value: string): string {
  return value
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}
