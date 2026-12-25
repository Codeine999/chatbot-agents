import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConversationSession } from '../../session/user-session.service';
import { RuleIntentService } from './rule-intent.service';
import { AiIntentClassifierService } from './ai-intent-classifier.service';
import { KnowledgeRetrievalService } from '../../knowledge/knowledge-retrieval.service';

import { RichMenuReplyCacheService } from '../menu/rich-menu-reply-cache.service';
import { parseMenuPostback } from '../../../shared/richMenu/menu-postback';
import {
  ChatContextMessage,
  KnowledgeRetrievalResult,
  LowConfidenceAnalysis,
  PreSearchHistory,
  PreSearchHook,
  PreSearchOutcome,
  RetrievalFallbackReason,
  RoomStateContext,
  RouteDecision,
} from '../../../shared/contracts/chat.types';
import type { ChatChannelKind } from '../../../shared/channel/channel-kinds';
import {
  ConversationHistoryService,
  type ConversationLine,
} from '../context/conversation-history.service';
import { linesFromContext } from '../answer/clarify/clarify-prompt';
import {
  DEFAULT_QUERY_REWRITE_CONFIG,
  readQueryRewriteConfig,
  type QueryRewriteConfig,
} from '../state/query-rewrite.config';
import { fromRule } from './utils/intent.utils';
import {
  logBlock,
  logSafeText,
  normalizeText,
} from '../../../utils/text.utils';
import type { LineAiUsageContext } from '../../usage/billing/ai-usage.types';
import {
  decideFromRetrieval,
  evidenceStrength,
  gateBeforeSearch,
  handoffFromKnowledge,
  isHandoffAnchor,
} from './utils/route-stages';
import { DecisionTraceService } from '../../decision-log/decision-trace.service';
import { detectPhatic } from './utils/phatic';
import { decidePhatic } from './utils/phatic-policy';
import { roomStateOf, type TurnMeta } from '../state/turn-meta.store';
import {
  DEFAULT_TURN_UNDERSTANDING_CONFIG,
  readTurnUnderstandingConfig,
  type TurnUnderstandingConfig,
} from '../state/turn-understanding.config';

/** Enough of the ranking curve to see a tie; [Retrieval] holds the full list. */
const MAX_LOGGED_SCORES = 5;
/** Three customer turns: what a follow-up can refer to. */
const PRE_SEARCH_MAX_LINES = 6;

/** The same history, as chat messages the answer model can also read. */
function contextMessageOf(line: ConversationLine): ChatContextMessage {
  return {
    role: line.speaker === 'customer' ? 'user' : 'assistant',
    // A staff reply is the shop speaking, but not the assistant's own words.
    text: line.speaker === 'admin' ? `แอดมิน: ${line.text}` : line.text,
    source:
      line.speaker === 'customer'
        ? 'USER'
        : line.speaker === 'admin'
          ? 'SYSTEM'
          : 'AI',
    createdAt: line.at,
  };
}

type UnderstoodTurn = Extract<PreSearchOutcome, { status: 'OK' }>;

@Injectable()
export class IntentRouterService {
  private readonly logger = new Logger(IntentRouterService.name);
  private readonly turnUnderstanding: TurnUnderstandingConfig;
  private readonly queryRewrite: QueryRewriteConfig;

  constructor(
    private readonly ruleIntentService: RuleIntentService,
    private readonly knowledgeRetrievalService: KnowledgeRetrievalService,
    private readonly aiIntentClassifierService: AiIntentClassifierService,
    private readonly richMenuReplies: RichMenuReplyCacheService,
    @Optional() private readonly decisionTrace?: DecisionTraceService,
    @Optional() config?: ConfigService,
    @Optional() private readonly history?: ConversationHistoryService,
  ) {
    this.turnUnderstanding = config
      ? readTurnUnderstandingConfig(config)
      : DEFAULT_TURN_UNDERSTANDING_CONFIG;
    this.queryRewrite = config
      ? readQueryRewriteConfig(config)
      : DEFAULT_QUERY_REWRITE_CONFIG;
  }

  async resolve(
    params: LineAiUsageContext & {
      userId: string;
      input: string;
      session: ConversationSession | undefined;
      recentMessages?: readonly ChatContextMessage[];
      postbackData?: string;
      /** What the room last did; empty when unknown or the feature is off. */
      meta?: TurnMeta;
      /** The room is waiting for an admin. */
      handoffPending?: boolean;
      /** Lazy ask-back check invoked only when the prior turn was clarifying. */
      isAskBackEnabled?: () => Promise<boolean> | boolean;
      /** Where the turn came from; absent means LINE. */
      channel?: ChatChannelKind;
      /** Back-office preview: no stored room, the Redis context is the history. */
      preview?: boolean;
      /** The turn joined several messages; each is searched on its own too. */
      questions?: readonly string[];
    },
  ): Promise<RouteDecision> {
    const {
      userId,
      input,
      session,
      recentMessages = [],
      lineMemberId,
      conversationId,
      turnId,
      postbackData,
      meta,
      handoffPending,
      isAskBackEnabled,
      channel,
      preview,
      questions,
    } = params;

    this.logger.debug(
      logBlock('Session', [
        `flow=${session?.flow ?? 'none'}`,
        `step=${session?.step ?? 'none'}`,
        `status=${session?.status ?? 'none'}`,
      ]),
    );

    // 1. Menu taps are tenant-configured and outrank text rules.
    const menuDecision = this.resolveRichMenu(postbackData, input);
    if (menuDecision) {
      this.decisionTrace?.note('rule', {
        menu: menuDecision.richMenuReply?.key ?? menuDecision.intent,
        reason: menuDecision.reason ?? null,
      });
      return this.logDecision(input, menuDecision);
    }

    // 2. Deterministic gates: decide now, or search (maybe with a rule label).
    const rule = this.ruleIntentService.detect(input);
    this.logger.debug(
      logBlock('Rule Detect', [
        `intent=${rule.intent}`,
        `confidence=${rule.confidence}`,
        `source=${rule.source}`,
        `reason=${JSON.stringify(rule.reason ?? '')}`,
      ]),
    );

    const inRegister =
      session?.status === 'ACTIVE' && session.flow === 'REGISTER';
    const gate = gateBeforeSearch({
      input,
      rule,
      inRegister,
      phaticDecision: this.phaticDecision(input, meta, handoffPending),
    });

    this.decisionTrace?.note('rule', {
      intent: rule.intent,
      confidence: rule.confidence,
      reason: rule.reason ?? null,
    });

    this.decisionTrace?.note('gate', {
      verdict: gate.kind,
      inRegister,
      ...(gate.kind === 'DECIDE'
        ? { action: gate.decision.action }
        : { label: gate.label?.intent ?? null }),
    });

    if (gate.kind === 'DECIDE') return this.logDecision(input, gate.decision);

    // 3. Retrieval owns cache -> DB -> embedding. When the room has history it
    // may first ask the model to make the message searchable alone.
    const preSearch = this.preSearch({
      userId,
      lineMemberId,
      conversationId,
      turnId,
      recentMessages,
      channel,
      preview,
      meta,
      handoffPending,
      // Registration input is form data, not a question to rewrite.
      enabled: this.queryRewrite.enabled && !inRegister,
    });
    const retrieval = await this.knowledgeRetrievalService.retrieve(input, {
      userId,
      lineMemberId,
      conversationId,
      turnId,
      recentMessages,
      disableProduct: inRegister,
      isAskBackEnabled,
      ...(questions ? { questions } : {}),
      ...(preSearch.hook ? { understand: preSearch.hook } : {}),
    });
    const outcome = preSearch.outcome();
    const understood = outcome?.status === 'OK' ? outcome : undefined;

    const decision = decideFromRetrieval(retrieval, input, gate.label);
    if (decision) {
      return this.logDecision(
        input,
        this.withSharedHistory(decision, understood),
        retrieval,
      );
    }

    // 4. Low confidence: the classifier decides BUSINESS vs GENERAL.
    return this.resolveLowConfidence({
      userId,
      lineMemberId,
      conversationId,
      turnId,
      input,
      recentMessages,
      retrieval,
      understood,
      fallbackReason: retrieval.fallbackReason,
      roomState: roomStateOf(
        handoffPending,
        meta,
        Date.now(),
        this.turnUnderstanding.limits.adminActiveWindowSec,
      ),
    });
  }

  /**
   * The hook retrieval calls (at most once) to rewrite the message from the
   * room's history, and a way to read what it found afterwards. No hook when
   * the feature is off: the search is then exactly what it was.
   *
   * The history comes from the database, the record the inbox shows: it holds
   * the turns that fell back, which the Redis context never keeps, and it is
   * cut at the customer's message, the window and the last context reset.
   */
  private preSearch(params: {
    userId: string;
    lineMemberId?: string;
    conversationId?: string;
    turnId?: string;
    recentMessages: readonly ChatContextMessage[];
    channel?: ChatChannelKind;
    preview?: boolean;
    meta?: TurnMeta;
    handoffPending?: boolean;
    enabled: boolean;
  }): { hook?: PreSearchHook; outcome: () => PreSearchOutcome | undefined } {
    let outcome: PreSearchOutcome | undefined;
    if (!params.enabled) return { outcome: () => undefined };

    let running: Promise<PreSearchOutcome> | undefined;
    const hook: PreSearchHook = (input) =>
      (running ??= this.understandBeforeSearch(input, params).then(
        (result) => (outcome = result),
      ));
    return { hook, outcome: () => outcome };
  }

  private async understandBeforeSearch(
    input: string,
    params: {
      userId: string;
      lineMemberId?: string;
      conversationId?: string;
      turnId?: string;
      recentMessages: readonly ChatContextMessage[];
      channel?: ChatChannelKind;
      preview?: boolean;
      meta?: TurnMeta;
      handoffPending?: boolean;
    },
  ): Promise<PreSearchOutcome> {
    const { userId, lineMemberId, conversationId, turnId } = params;
    let history: PreSearchHistory;
    if (params.preview) {
      // No stored room: the simulated customer's Redis context is all there is.
      history = {
        source: 'CONTEXT',
        messages: linesFromContext(params.recentMessages)
          .slice(-PRE_SEARCH_MAX_LINES)
          .map(contextMessageOf),
      };
    } else {
      // A room the database cannot answer for has no history to rewrite from;
      // Redis may still hold a context that was cleared in the database's view.
      const lines =
        (await this.history?.recent({
          channel: params.channel,
          conversationId,
          turnId,
          windowMs: this.queryRewrite.windowSec * 1000,
          since: params.meta?.contextResetAt,
          maxLines: PRE_SEARCH_MAX_LINES,
        })) ?? [];
      history = { source: 'DATABASE', messages: lines.map(contextMessageOf) };
    }
    if (!history.messages.some((message) => message.role === 'user')) {
      return { status: 'SKIPPED', reason: 'NO_HISTORY' };
    }

    const result = await this.aiIntentClassifierService.understandBeforeSearch(
      input,
      {
        userId,
        lineMemberId,
        conversationId,
        turnId,
        recentMessages: history.messages,
        // Only whether staff are awaited: the other room state is clock-derived
        // and would give a retry a new billing key.
        ...(params.handoffPending
          ? { roomState: { waitingForStaff: true } }
          : {}),
      },
    );
    return result.status === 'OK'
      ? { status: 'OK', understanding: result.understanding, history }
      : { status: 'FAILED', reason: result.reason, history };
  }

  /** The answer model reads the history the rewrite read, not a different one. */
  private withSharedHistory(
    decision: RouteDecision,
    understood: UnderstoodTurn | undefined,
  ): RouteDecision {
    if (
      !understood ||
      (decision.action !== 'ANSWER_KNOWLEDGE' &&
        decision.action !== 'GENERAL_QUESTION')
    ) {
      return decision;
    }
    return { ...decision, contextMessages: understood.history.messages };
  }

  /**
   * A bare acknowledgement ("ครับ", "👍", "??") is answered from state with no
   * search and no model, or left alone when it answers something. Null when
   * the message is not purely phatic.
   */
  private phaticDecision(
    input: string,
    meta: TurnMeta = {},
    handoffPending = false,
  ): RouteDecision | null {
    const phatic = detectPhatic(input);
    if (!phatic) return null;

    const verdict = decidePhatic(phatic.kind, {
      meta,
      handoffPending,
      now: Date.now(),
      limits: this.turnUnderstanding.limits,
    });
    this.decisionTrace?.note('rule', {
      phatic: phatic.kind,
      reply: verdict?.reply ?? 'ROUTE_NORMALLY',
      lastAct: meta.lastAct ?? null,
      handoffPending,
    });
    if (!verdict) return null;

    return {
      action: 'SMALL_TALK_REPLY',
      intent: 'UNKNOWN',
      confidence: 1,
      source: 'RULE',
      reason: `phatic ${phatic.kind} -> ${verdict.reply}`,
      smallTalk: { reply: verdict.reply, kind: phatic.kind },
    };
  }

  async resolveLowConfidence(
    params: LineAiUsageContext & {
      userId: string;
      input: string;
      recentMessages?: readonly ChatContextMessage[];
      retrieval?: KnowledgeRetrievalResult;
      /**
       * The pre-search rewrite already classified this turn and the search ran
       * on its question: no second call, no second search.
       */
      understood?: UnderstoodTurn;
      fallbackReason?: RetrievalFallbackReason;
      roomState?: RoomStateContext;
    },
  ): Promise<RouteDecision> {
    const {
      userId,
      input,
      recentMessages = [],
      retrieval,
      understood,
      fallbackReason,
      roomState,
      lineMemberId,
      conversationId,
      turnId,
    } = params;
    const shared = understood
      ? { contextMessages: understood.history.messages }
      : {};
    let analysis: LowConfidenceAnalysis;
    if (understood) {
      analysis = {
        classification: understood.understanding.classification,
        confidence: understood.understanding.confidence,
      };
      this.decisionTrace?.note('classifier', {
        reusedPreSearch: true,
        classification: analysis.classification,
        selectedEvidence: retrieval?.selectedItems.length ?? 0,
      });
    } else {
      this.decisionTrace?.enter('classifier');
      analysis = await this.aiIntentClassifierService.classifyLowConfidence(
        input,
        {
          userId,
          lineMemberId,
          conversationId,
          turnId,
          recentMessages,
          ...(roomState ? { roomState } : {}),
        },
      );

      this.decisionTrace?.note('classifier', {
        classification: analysis.classification,
        confidence: analysis.confidence,
        reason: analysis.reason ?? null,
        failed: analysis.failed ?? false,
        selectedEvidence: retrieval?.selectedItems.length ?? 0,
        standaloneQuery: analysis.standaloneQuery ?? null,
        questions: analysis.questions ?? [],
      });
    }

    if (analysis.classification === 'GENERAL') {
      return this.logDecision(
        input,
        {
          action: 'GENERAL_QUESTION',
          intent: 'GENERAL_QUESTION',
          confidence: analysis.confidence,
          source: 'AI',
          reason: 'low-confidence retrieval classified as GENERAL',
          fallbackReason,
          ...shared,
        },
        retrieval,
      );
    }

    // The classifier also rewrote a follow-up ("แล้วราคาล่ะ") into a question
    // that can be searched alone. Search once more with it and ground the
    // answer on whichever result has the stronger evidence. (Already done by
    // the pre-search rewrite when `understood`: the search ran on that question.)
    let evidence = retrieval;
    let resolvedQuery = retrieval?.searchQuery ?? input;
    const rewritten =
      understood || analysis.failed ? undefined : analysis.standaloneQuery;
    if (rewritten && normalizeText(rewritten) !== normalizeText(input)) {
      const second = await this.knowledgeRetrievalService.retrieve(rewritten, {
        userId,
        lineMemberId,
        conversationId,
        turnId,
        // Already standalone: no second history rewrite, no product planner,
        // and never a DIRECT preset for words the customer did not type.
        recentMessages: [],
        disableProduct: true,
        forceGrounded: true,
      });
      const useRewrite =
        second.selectedItems.length > 0 &&
        evidenceStrength(second) >= evidenceStrength(retrieval);
      if (useRewrite) {
        evidence = second;
        resolvedQuery = rewritten;
        // The decision log reads the last retrieval note that carries a query.
        this.decisionTrace?.note('retrieval', {
          query: rewritten,
          rewritten: true,
          by: 'classifier',
        });
      }
      this.decisionTrace?.note('classifier', {
        reRetrieved: true,
        usedRewrite: useRewrite,
      });
    }

    // Low-confidence candidates do not prove a business question, but once the
    // classifier says BUSINESS they still ground the answer (paraphrases whose
    // vocabulary differs from the stored knowledge).
    if (evidence?.selectedItems.length && !analysis.failed) {
      // A handoff anchor means the customer asked for a human: hand off for
      // real instead of answering from the row's text.
      if (isHandoffAnchor(evidence.selectedItems[0])) {
        return this.logDecision(input, handoffFromKnowledge(), evidence);
      }

      return this.logDecision(
        input,
        {
          action: 'ANSWER_KNOWLEDGE',
          intent: 'ANSWER_KNOWLEDGE',
          confidence: analysis.confidence,
          source: 'AI',
          reason: 'low-confidence candidates classified as BUSINESS',
          resolvedQuery,
          retrieval: evidence,
          ...shared,
        },
        evidence,
      );
    }

    return this.logDecision(
      input,
      {
        action: 'CONTACT_ADMIN',
        intent: 'CONTACT_ADMIN',
        confidence: analysis.confidence,
        source: 'AI',
        reason: 'low-confidence retrieval classified as BUSINESS',
        businessFallback: true,
        fallbackReason,
      },
      retrieval,
    );
  }

  private resolveRichMenu(
    postbackData: string | undefined,
    input: string,
  ): RouteDecision | null {
    if (postbackData) {
      const parsed = parseMenuPostback(postbackData);

      if (parsed?.kind === 'intent') {
        return {
          ...fromRule({
            intent: parsed.intent,
            confidence: 1,
            source: 'RULE',
            reason: 'rich menu postback',
          }),
          source: 'RULE',
        };
      }

      if (parsed?.kind === 'reply') {
        const match = this.richMenuReplies.byKey(parsed.key);

        if (match) {
          return {
            action: 'RICH_MENU_REPLY',
            intent: 'RICH_MENU_REPLY',
            confidence: 1,
            source: 'DATABASE',
            reason: `rich menu key ${match.key}`,
            richMenuReply: match,
          };
        }

        this.logger.warn(
          logBlock('RichMenu', [
            `key=${parsed.key}`,
            'result=no active reply; falling through to normal routing',
          ]),
        );
      }
    }

    const byLabel = this.richMenuReplies.byLabel(input);

    if (byLabel) {
      return {
        action: 'RICH_MENU_REPLY',
        intent: 'RICH_MENU_REPLY',
        confidence: 1,
        source: 'DATABASE',
        reason: `rich menu label "${byLabel.label}"`,
        richMenuReply: byLabel,
      };
    }

    return null;
  }

  private logDecision(
    input: string,
    decision: RouteDecision,
    retrieval?: KnowledgeRetrievalResult,
  ): RouteDecision {
    // Per-candidate scores are already on the [Retrieval] line; keep this one
    // to the decision itself so a flow reads as one line per stage.
    const evidence =
      retrieval?.selectedItems.map((item) => `${item.source}:${item.id}`) ?? [];
    const scores = (retrieval?.topScores ?? [])
      .slice(0, MAX_LOGGED_SCORES)
      .map((score) => score.toFixed(5));
    const hiddenScores = (retrieval?.topScores.length ?? 0) - scores.length;
    this.logger.debug(
      logBlock('Routing', [
        `query=${JSON.stringify(logSafeText(input))}`,
        `action=${decision.action}`,
        `intent=${decision.intent}`,
        `source=${decision.source}`,
        `confidence=${decision.confidence}`,
        // Rule/session gates answer before any search runs. Saying so beats
        // printing candidates=0, which reads as "searched and found nothing".
        retrieval ? null : 'retrieval=skipped (decided before search)',
        retrieval ? `retrievalRoute=${retrieval.route}` : null,
        retrieval ? `match=${retrieval.matchType}` : null,
        retrieval ? `candidates=${retrieval.items.length}` : null,
        retrieval ? `contextCandidates=${evidence.length}` : null,
        retrieval?.product
          ? `productMode=${retrieval.product.plan.mode}`
          : null,
        retrieval?.product
          ? `productStatus=${retrieval.product.result.status}`
          : null,
        retrieval?.product
          ? `productFailed=${retrieval.product.failed ?? false}`
          : null,
        retrieval?.product
          ? `productChoices=${retrieval.product.result.choices.length}`
          : null,
        scores.length
          ? `topScores=[${scores.join(', ')}${hiddenScores > 0 ? `, +${hiddenScores}` : ''}]`
          : null,
        scores.length
          ? `scoreGap=${retrieval?.scoreGap?.toFixed(5) ?? '-'}`
          : null,
        evidence.length
          ? `candidateRefs=${evidence.join('\n            ')}`
          : null,
        `reasonCode=${decision.fallbackReason ?? retrieval?.fallbackReason ?? '-'}`,
        `reason=${JSON.stringify(decision.reason ?? '')}`,
      ]),
    );
    return decision;
  }
}
