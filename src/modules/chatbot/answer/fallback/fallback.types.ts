import type {
  ChatChannelKind,
  ChatContextMessage,
  HandoffDraft,
} from '../../../../shared/contracts/chat.types';
import type { LineAiUsageContext } from '../../../usage/billing/ai-usage.types';
import type { TurnMeta } from '../../state/turn-meta.store';

/** What a handoff needs to know about its turn (`FALLBACK_CONTEXTUAL=on`). */
export type FallbackTurn = Readonly<{
  input: string;
  usage: LineAiUsageContext & { userId: string };
  /** The history the grounded call reads: the rewrite's, when it had one. */
  messages: readonly ChatContextMessage[];
  channel?: ChatChannelKind;
  preview?: boolean;
  meta: TurnMeta;
}>;

export type HandoffText = Readonly<{
  /** Fixed text for when there is no model reply. */
  text: string;
  draft?: HandoffDraft;
  askedAbout?: string;
  /** No model was asked about this turn yet. */
  needsCall?: boolean;
  /** A `contact.admin` knowledge row decided the handoff. */
  anchor?: boolean;
}>;
