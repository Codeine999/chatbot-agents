import type { ChatChannelKind } from '../channel/channel-kinds';
import type { PhaticKind } from '../../modules/chatbot/intent/utils/phatic';

/** Runtime list so a rich menu button can be validated against it. */
export const CHAT_INTENTS = [
  'GREET',
  'REGISTER',
  'GENERAL_QUESTION',
  'ANSWER_KNOWLEDGE',
  'REGISTER_HOW_TO',
  'CONTACT_ADMIN',
  'RICH_MENU_REPLY',
  'CANCEL',
  'UNKNOWN',
] as const;

export type ChatIntent = (typeof CHAT_INTENTS)[number];

export type ChatAction =
  | 'CANCEL_SESSION'
  | 'CONTINUE_REGISTER'
  | 'START_REGISTER'
  | 'CONTINUE_AI_CHAT'
  | 'START_AI_CHAT'
  | 'ANSWER_KNOWLEDGE'
  | 'GENERAL_QUESTION'
  | 'FALLBACK'
  | 'CLARIFY'
  | 'CONTACT_ADMIN'
  | 'RICH_MENU_REPLY'
  | 'SMALL_TALK_REPLY'
  | 'DEFAULT';

export type IntentSource =
  | 'SESSION'
  | 'RULE'
  | 'CACHE'
  | 'DATABASE'
  | 'EMBEDDING'
  | 'AI';

export type IntentResult = {
  intent: ChatIntent;
  confidence: number;
  source: 'RULE';
  reason?: string;
};

export type LowConfidenceClassification = 'BUSINESS' | 'GENERAL';

export type LowConfidenceAnalysis = Readonly<{
  classification: LowConfidenceClassification;
  confidence: number;
  reason?: string;
  /** The latest message with its subject filled in from history; a search aid only. */
  standaloneQuery?: string;
  /** Separate questions found in one message (max 3); recorded, not yet searched one by one. */
  questions?: readonly string[];
  /** Budget, provider or validation failure; must never authorize generation. */
  failed?: boolean;
}>;

export type KnowledgeMatchType =
  | 'EXACT'
  | 'KEYWORD'
  | 'EMBEDDING'
  | 'HYBRID'
  | 'NONE';

export type KnowledgeRoute = 'DIRECT' | 'RAG' | 'LOW_CONFIDENCE';

/** Why retrieval did not answer confidently; routing branches on it. */
export type RetrievalFallbackReason =
  /** A follow-up refers to something missing from recent context. */
  | 'MISSING_USER_INFORMATION'
  /** Nothing searchable is left after normalization. */
  | 'NO_SEARCH_RESULTS'
  /** A required source failed, so partial evidence is not trusted. */
  | 'RETRIEVAL_ERROR'
  /** Selected evidence disagrees with itself. */
  | 'CONFLICTING_CANDIDATES'
  /** Candidates exist but none is usable as evidence. */
  | 'NO_USABLE_EVIDENCE'
  /** Evidence selected, but too weak to skip the classifier. */
  | 'BELOW_MIN_VECTOR_SIMILARITY';

export type KnowledgeRetrievalResult = Readonly<{
  route: KnowledgeRoute;
  matchType: KnowledgeMatchType;
  items: readonly KnowledgeItem[];
  selectedItems: readonly KnowledgeItem[];
  topScores: readonly number[];
  scoreGap: number | null;
  fallbackReason?: RetrievalFallbackReason;
  product?: ProductWorkflow;
  /** The product planner already classified this turn as a store question. */
  plannerIntent?: 'KNOWLEDGE';
  /**
   * The question the legacy search actually ran on when it differs from the
   * customer's text (the pre-search rewrite). Absent: the text itself.
   */
  searchQuery?: string;
}>;

/** What the pre-search rewrite decided about the latest message. */
export type PreSearchUnderstanding = Readonly<{
  classification: LowConfidenceClassification;
  confidence: number;
  /** The latest message made searchable alone; the message itself when it already is. */
  standaloneQuery: string;
  /** It refers to one thing but the history names several and does not say which. */
  ambiguousReference: boolean;
}>;

/** Why a rewrite was not usable; the search then runs on the customer's text. */
export type PreSearchFailReason =
  | 'PARSE'
  | 'LENGTH'
  | 'EMPTY'
  | 'TOO_LONG'
  | 'TIMEOUT'
  | 'PROVIDER'
  | 'BUDGET';

/** The history the rewrite read, kept so the answer model can read the same. */
export type PreSearchHistory = Readonly<{
  source: 'DATABASE' | 'CONTEXT';
  messages: readonly ChatContextMessage[];
}>;

export type PreSearchOutcome =
  | Readonly<{
      status: 'OK';
      understanding: PreSearchUnderstanding;
      history: PreSearchHistory;
    }>
  | Readonly<{ status: 'SKIPPED'; reason: 'NO_HISTORY' }>
  | Readonly<{
      status: 'FAILED';
      reason: PreSearchFailReason;
      history: PreSearchHistory;
    }>;

/**
 * Reads the room's history and asks the model once. Memoized per turn by the
 * router; the retrieval service decides whether to call it at all.
 */
export type PreSearchHook = (input: string) => Promise<PreSearchOutcome>;

export type RouteDecision = {
  action: ChatAction;
  intent: ChatIntent;
  confidence: number;
  source: IntentSource;
  reason?: string;
  resolvedQuery?: string;
  retrieval?: KnowledgeRetrievalResult;
  businessFallback?: boolean;
  fallbackReason?: RetrievalFallbackReason;
  /**
   * CONTACT_ADMIN came from the `contact.admin` knowledge row, not from the
   * customer typing or tapping a request for staff. Such a match repeats on
   * every message about the same problem, so a room that already waits gets
   * the waiting notice at most once per cooldown.
   */
  handoffAnchor?: true;
  /**
   * The history the pre-search rewrite read. The answer model gets the same
   * lines, so it and the search see one conversation. Absent: Redis context.
   */
  contextMessages?: readonly ChatContextMessage[];
  /** Set by RICH_MENU_REPLY: the tenant-authored answer to send verbatim. */
  richMenuReply?: { key: string; label: string; replyText: string };
  /**
   * Set by SMALL_TALK_REPLY: the waiting notice, silence, or GENERAL (one
   * general-chat call with the history, no retrieval and no classifier).
   */
  smallTalk?: { reply: SmallTalkReply; kind: PhaticKind };
};

/** A bare acknowledgement answered without retrieval or the classifier. */
export type SmallTalkReply =
  | 'HANDOFF_WAITING'
  | 'HANDOFF_WAITING_NUDGE'
  | 'SILENT'
  | 'GENERAL';

export type ChatContextRole = 'user' | 'assistant';

export type ChatResponseSource =
  | 'SYSTEM'
  | 'RULE'
  | 'KNOWLEDGE'
  | 'AI'
  | 'REGISTRATION';

export type ChatContextMessage = Readonly<{
  role: ChatContextRole;
  text: string;
  source: 'USER' | ChatResponseSource;
  createdAt: number;
  catalogRefs?: readonly CatalogRef[];
  /** The assistant asked what an unresolved reference ("อันนี้") meant. */
  clarifying?: true;
}>;

/** Where a turn came from. Absent means LINE, so existing callers are unchanged. */
export type { ChatChannelKind };

export type ChatContextPolicy = 'INCLUDE' | 'EXCLUDE' | 'CLEAR';

/** What the assistant just did, so the next short message can be read in context. */
export type AssistantAct =
  /** Gave business information (DIRECT / RAG / PRODUCT / partial). */
  | 'ANSWERED'
  /** Asked the customer something and waits: CLARIFY, product asking for input. */
  | 'ASKED'
  /** Greeting, menu or rich menu. */
  | 'GREETED'
  /** Canned acknowledgement of a bare acknowledgement. */
  | 'ACKED'
  /** Said staff will come: CONTACT_ADMIN, fallback with requestAdmin, waiting notice. */
  | 'HANDOFF_NOTICE'
  /** Could not answer and did not hand off. */
  | 'FALLBACK'
  /** Small talk, general answer or cancel. */
  | 'GENERAL';

export type ChatResponse = Readonly<{
  /** Contextual fallback only; kept in TurnMeta once the reply is delivered. */
  fallbackNotice?: FallbackNotice;
  text: string;
  source: ChatResponseSource;
  contextPolicy: ChatContextPolicy;
  catalogRefs?: readonly CatalogRef[];
  assistantAct?: AssistantAct;
  /** Only with act ASKED: the question put to the customer (redacted, short). */
  askedText?: string;
  /**
   * The reply asks what an unresolved reference ("อันนี้") meant. Kept in the
   * chat context so the customer's short answer completes the earlier
   * question at retrieval (resolveRetrievalQuery), whatever words were used.
   */
  clarifying?: true;
}>;

export type ChatRequest = LineAiUsageContext &
  Readonly<{
    userId: string;
    text: string;
    recentMessages?: readonly ChatContextMessage[];
    /** A turn over several messages: each one that asks something (2 or more). */
    questions?: readonly string[];
    /** How many messages this turn joined; absent for a single one. */
    joinedMessages?: number;
    /**
     * `postback.data` when a rich menu tap produced this turn. Text typed by a
     * customer never carries it, so its presence is proof of a real tap.
     */
    postbackData?: string;
    /**
     * Back-office preview of the customer view. The simulated customer has no
     * LINE identity, so flows that create customer records (registration)
     * are refused instead of writing a real member.
     */
    preview?: boolean;
    /** Channels other than LINE cannot run flows that need a LINE identity (registration). */
    channel?: ChatChannelKind;
    /** The room is waiting for an admin (`waiting_admin`); read from the inbound save. */
    handoffPending?: boolean;
  }>;

export type ImageChatRequest = LineAiUsageContext &
  Readonly<{
    userId: string;
    image?: AiProviderImage;
    recentMessages?: readonly ChatContextMessage[];

    channel?: ChatChannelKind;
  }>;

export type StickerChatRequest = LineAiUsageContext &
  Readonly<{
    userId: string;
    packageId: string;
    stickerId: string;
    text?: string;
    keywords?: readonly string[];
    recentMessages?: readonly ChatContextMessage[];
  }>;

/**
 * Compact room-state facts passed to the classifier and general chat when the
 * room is waiting for staff, so non-whitelisted typos or follow-ups never get
 * greeted as a brand-new conversation.
 */
export type RoomStateContext = Readonly<{
  waitingForStaff: boolean;
  lastAssistantAct?: AssistantAct;
  waitingSinceMinutes?: number;
  adminRecentlyReplied?: boolean;
}>;

/**
 * `userId`, `lineMemberId` and `conversationId` travel together so a billed
 * AI call can be attributed to the LINE thread that triggered it.
 */
export type AiRequestContext = LineAiUsageContext &
  Readonly<{
    recentMessages?: readonly ChatContextMessage[];
    /** Present only when room state matters (e.g. `waiting_admin`). */
    roomState?: RoomStateContext;
  }>;

export type AskBackPayload = Readonly<{
  question: string;
  missing: readonly string[];
  options: readonly string[];
  evidenceIds: readonly string[];
  sourceItems: readonly KnowledgeItem[];
  fromGuideOnly?: true;
}>;

export type KnowledgeAnswerContext = AiRequestContext &
  Readonly<{
    /** Present only when `FALLBACK_CONTEXTUAL=on`. */
    contextualFallback?: Readonly<{ reportedTopics: readonly string[] }>;
    retrievalQuery?: string;
    retrieval?: KnowledgeRetrievalResult;
    /**
     * The route skipped the BUSINESS/GENERAL classifier, so the grounded model
     * may hand a non-business message to general chat instead of staff.
     */
    allowGeneralExit?: boolean;
    /**
     * Pre-resolved per-turn runtime setting and effective Ask-Back mode so
     * retrieval and grounded answering share one DB read and one consistent mode.
     */
    runtimeSetting?: AiRuntimeSetting;
    askBackMode?: AskBackMode;
  }>;

/** Model text for a turn that hands off; see `FALLBACK_CONTEXTUAL`. */
export type HandoffDraft = Readonly<{
  reply: string;
  topic: string;
  adminSummary: string;
  sameAsBefore: boolean;
}>;

/** What a delivered fallback reply leaves behind for the next turns. */
export type FallbackNotice = Readonly<{
  kind: 'FALLBACK' | 'REPEAT' | 'THANKS';
  text?: string;
  topic?: string;
}>;

export type AiAnswerResult = Readonly<{
  text: string;
  isFallback: boolean;
  /** Contextual fallback only: text the grounded call wrote for the handoff. */
  handoffDraft?: HandoffDraft;
  /** Contextual fallback only: the model's `askedAbout`, a backup topic. */
  askedAbout?: string;
  /** Contextual fallback only: no model was asked, so one small call may be. */
  needsFallbackCall?: boolean;
  /** Contextual fallback only: questions of a partial answer left for staff. */
  unanswered?: readonly string[];
  catalogRefs?: readonly CatalogRef[];
  /** Part of the message was answered from evidence; staff must follow up on the rest. */
  handoff?: boolean;
  /** The grounded model judged the message non-business and general chat answered. */
  general?: boolean;
  /**
   * Grounded model asked for missing customer information (`NEED_INFO` or
   * guide-only `ANSWER` in `on` mode). Paired with `isFallback: true` as a
   * fail-safe default: callers that ignore `askBack` safely hand off instead
   * of sending `fallbackMessage` as a normal non-handoff reply.
   */
  askBack?: AskBackPayload;
}>;

export type KnowledgeItem = {
  source: 'ANSWER_PATTERN' | 'MICRO_KNOWLEDGE' | 'PRODUCT';
  id: string;
  title?: string;
  category?: string | null;
  content: string;
  answer?: string;
  /** Ranking signal, never a calibrated answer-confidence probability. */
  score: number;
  renderMode?: 'DIRECT' | 'REWRITE';
  metadata?: Record<string, unknown>;
};

import type { AiProviderImage } from '../../ai-provider/types/ai-provider.types';
import type { AiRuntimeSetting } from '../../modules/ai/prompt/ai-runtime.types';
import type { AskBackMode } from '../../modules/chatbot/ask-back/ask-back-mode';
import type { LineAiUsageContext } from '../../modules/usage/billing/ai-usage.types';
import type {
  CatalogRef,
  ProductWorkflow,
} from '../../modules/products/search/product-search.types';
