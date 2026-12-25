import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { rethrowPendingAiUsage } from '../usage/billing/pending-ai-usage.error';
import { rethrowInsufficientCredit } from '../usage/credit-point/insufficient-credit.exception';
import {
  logBlock,
  logSafeText,
  normalizeText,
  redactPii,
} from '../../utils/text.utils';
import {
  MAX_RAG_CONTEXTS,
  MAX_RETRIEVAL_CANDIDATES,
  DEFAULT_VECTOR_CANDIDATE_MIN_SIMILARITY,
  DEFAULT_LEXICAL_CANDIDATE_MIN_SCORE,
  DEFAULT_LEXICAL_MIN_COVERAGE,
  DEFAULT_RAG_MIN_VECTOR_SIMILARITY,
  MAX_RAG_EVIDENCE_CHARACTERS,
  isAskGuide,
} from '../../shared/knowledge/knowledge-routing.constants';
import {
  ChatContextMessage,
  KnowledgeItem,
  KnowledgeRetrievalResult,
  PreSearchHook,
} from '../../shared/contracts/chat.types';
import { AnswerPatternCacheService } from './answer-pattern-cache.service';
import { AnswerPatternService } from './answer-pattern.service';
import { filterByPlace } from '../../shared/knowledge/knowledge-places';
import { MicroKnowledgeService } from './micro-knowledge.service';
import { SemanticSearchService } from './semantic-search.service';
import {
  hasOpenClarifyingAssistant,
  resolveRetrievalQuery,
} from './retrieval-query-planner.service';
import {
  FOLLOW_UP,
  STANDALONE_QUESTION_MARKER,
} from './utils/follow-up-patterns';
import { PrismaService } from '../../prisma/prisma.service';
import { CommerceScopeService } from '../commerce/commerce-scope.service';
import {
  catalogLexicon,
  loadCatalogContext,
} from '../products/search/catalog-fields';
import {
  knowledgeScope,
  KnowledgeScope,
} from '../../shared/knowledge/knowledge-scope';
import type { LineAiUsageContext } from '../usage/billing/ai-usage.types';
import { isUsableKnowledge } from './utils/knowledge-answer.policy';
import { ProductRetrievalService } from '../products/rag/product-retrieval.service';
import type { EmbeddingResult } from '../../infra/embedding/embedding-adapter.interface';
import { DecisionTraceService } from '../decision-log/decision-trace.service';
import {
  hasConflicts,
  isRelated,
  itemKey,
  lexicalCoverage,
  mergeQuestionResults,
  rankCandidates,
  rawMetric,
  retrievalResult,
} from './retrieval-evidence';

/** Enough rows to explain the winner without burying the flow. */
const MAX_LOGGED_CANDIDATES = 5;
const ENTITY_MARKERS_TTL_MS = 5 * 60_000;

type RetrievalContext = LineAiUsageContext &
  Readonly<{
    recentMessages?: readonly ChatContextMessage[];
    disableProduct?: boolean;
    embedding?: EmbeddingResult;
    forceGrounded?: boolean;
    /** Lazy check invoked only when the prior turn was a clarifying question. */
    isAskBackEnabled?: () => Promise<boolean> | boolean;
    /**
     * Rewrites the message from the room's history before the legacy search.
     * Absent (flag off, or a caller that already has a standalone question):
     * the search is exactly what it was.
     */
    understand?: PreSearchHook;
    /** The messages joined into this turn; each is also searched alone. */
    questions?: readonly string[];
    /** One of those searches: the turn's trace belongs to the joined one. */
    oneQuestion?: true;
  }>;

/** What the pre-search step decided for the legacy search. */
type PreSearchStep =
  /** Search `query`; `rewritten` is false when the message already stood alone. */
  | Readonly<{ kind: 'USE'; query: string; rewritten: boolean }>
  /** The message points at one of several things in the history. */
  | Readonly<{ kind: 'MISSING' }>
  /** Not used: the search runs on the message through the query resolver. */
  | Readonly<{ kind: 'NONE' }>;

const NO_PRE_SEARCH: PreSearchStep = { kind: 'NONE' };

@Injectable()
export class KnowledgeRetrievalService {
  private readonly logger = new Logger(KnowledgeRetrievalService.name);
  private readonly scope: KnowledgeScope;
  private readonly vectorNoiseFloor: number;
  private readonly lexicalNoiseFloor: number;
  private readonly lexicalMinCoverage: number;
  private readonly ragMinVectorSimilarity: number;
  private cachedEntityMarkers: {
    value: readonly string[];
    expiresAt: number;
  } | null = null;

  constructor(
    private readonly patterns: AnswerPatternService,
    private readonly cache: AnswerPatternCacheService,
    private readonly semantic: SemanticSearchService,
    private readonly micro: MicroKnowledgeService,
    config: ConfigService,
    @Optional() private readonly products?: ProductRetrievalService,
    @Optional() private readonly decisionTrace?: DecisionTraceService,
    @Optional() private readonly scopes?: CommerceScopeService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.scope = knowledgeScope(config);
    // Candidate/noise thresholds only. Never compare these against RRF scores.
    this.vectorNoiseFloor = z.coerce
      .number()
      .min(-1)
      .max(1)
      .parse(
        config.get('KNOWLEDGE_VECTOR_CANDIDATE_MIN_SIMILARITY') ??
          DEFAULT_VECTOR_CANDIDATE_MIN_SIMILARITY,
      );
    this.lexicalNoiseFloor = z.coerce
      .number()
      .nonnegative()
      .parse(
        config.get('KNOWLEDGE_LEXICAL_CANDIDATE_MIN_SCORE') ??
          DEFAULT_LEXICAL_CANDIDATE_MIN_SCORE,
      );
    this.lexicalMinCoverage = z.coerce
      .number()
      .min(0)
      .max(1)
      .parse(
        config.get('KNOWLEDGE_LEXICAL_MIN_COVERAGE') ??
          DEFAULT_LEXICAL_MIN_COVERAGE,
      );
    // Confidence gate on cosine similarity, also never compared with RRF.
    this.ragMinVectorSimilarity = z.coerce
      .number()
      .min(-1)
      .max(1)
      .parse(
        config.get('KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY') ??
          DEFAULT_RAG_MIN_VECTOR_SIMILARITY,
      );
  }

  /** Single deterministic pass: cache -> DB -> ONE embedding -> both sources. */
  async retrieve(
    message: string,
    context: RetrievalContext = {},
  ): Promise<KnowledgeRetrievalResult> {
    // The product gate may need the legacy result first; compute (and bill) it once.
    this.decisionTrace?.enter('retrieval');
    // The product gate reads the history itself, so what it asks of the legacy
    // search is always the customer's own text: a rewrite it may then discard
    // would cost a call for nothing.
    const { understand, questions, ...plain } = context;
    // Around the searches that answer only, never the product-policy callback.
    const search = (searchContext: RetrievalContext) =>
      questions && questions.length > 1
        ? this.searchEach(message, questions, searchContext)
        : this.matchKnowledgePipeline(message, searchContext);
    let rawLegacy: Promise<KnowledgeRetrievalResult> | undefined;
    const runRawLegacy = () => (rawLegacy ??= search(plain));
    // The search that answers: rewrites first, unless the product gate already
    // ran the raw one (then that result stands, as it always did).
    let understoodLegacy: Promise<KnowledgeRetrievalResult> | undefined;
    const runLegacy = () =>
      rawLegacy || !understand
        ? runRawLegacy()
        : (understoodLegacy ??= search({ ...plain, understand }));
    const product = !context.disableProduct
      ? await this.products?.retrieveProduct(
          message,
          plain,
          (query, embedding, forceGrounded) =>
            this.matchKnowledgePipeline(query, {
              ...plain,
              turnId: context.turnId
                ? `product-policy:${context.turnId}`
                : undefined,
              embedding,
              forceGrounded,
            }),
          runRawLegacy,
        )
      : undefined;
    const result = product ?? (await runLegacy());
    this.logRetrieval(message, result);
    this.decisionTrace?.retrieval(result);
    this.decisionTrace?.note('retrieval', {
      route: result.route,
      matchType: result.matchType,
      fallbackReason: result.fallbackReason ?? null,
      candidates: result.items.length,
      selected: result.selectedItems.map((item) => itemKey(item)),
      plannerIntent: result.plannerIntent ?? null,
      product: Boolean(result.product),
    });
    return result;
  }

  /**
   * The joined text as usual, plus each question by itself: one search over
   * several subjects dilutes every one of them below the confidence gate.
   */
  private async searchEach(
    message: string,
    questions: readonly string[],
    context: RetrievalContext,
  ): Promise<KnowledgeRetrievalResult> {
    const { understand, embedding, ...shared } = context;
    const [joined, ...each] = await Promise.all([
      this.matchKnowledgePipeline(message, {
        ...shared,
        understand,
        embedding,
      }),
      ...questions.map((question) =>
        this.matchKnowledgePipeline(question, {
          ...shared,
          recentMessages: [],
          forceGrounded: true,
          oneQuestion: true,
        }),
      ),
    ]);
    return mergeQuestionResults(joined, each);
  }

  /**
   * Business wording that marks an item name ("รุ่น", "เส้นทาง", "หลักสูตร").
   * Cached briefly in memory and only loaded on follow-up messages so normal
   * turns and DIRECT cache hits stay zero-DB. A deployment without a readable
   * company falls back to ECOMMERCE, as the catalog does everywhere else.
   */
  private async entityMarkers(): Promise<readonly string[]> {
    const now = Date.now();
    if (this.cachedEntityMarkers && now < this.cachedEntityMarkers.expiresAt) {
      return this.cachedEntityMarkers.value;
    }
    const fallback = catalogLexicon(null).entityMarkers;
    if (!this.scopes || !this.prisma) return fallback;
    try {
      const scope = await this.scopes.forLineDeployment();
      const catalog = await loadCatalogContext(this.prisma, scope);
      const markers = catalog.lexicon.entityMarkers;
      this.cachedEntityMarkers = {
        value: markers,
        expiresAt: now + ENTITY_MARKERS_TTL_MS,
      };
      return markers;
    } catch (error) {
      this.logger.warn(
        `business wording unavailable, using default: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return fallback;
    }
  }

  /** The legacy search; names the question it ran on when the model rewrote it. */
  private async matchKnowledgePipeline(
    message: string,
    context: RetrievalContext = {},
  ): Promise<KnowledgeRetrievalResult> {
    const search: { rewrittenTo?: string } = {};
    const result = await this.runLegacyPipeline(message, context, search);
    return search.rewrittenTo
      ? { ...result, searchQuery: search.rewrittenTo }
      : result;
  }

  private async runLegacyPipeline(
    message: string,
    context: RetrievalContext,
    search: { rewrittenTo?: string },
  ): Promise<KnowledgeRetrievalResult> {
    const redacted = redactPii(message);
    const recentMessages = context.recentMessages ?? [];
    const step = context.understand
      ? await this.preSearch(message, redacted, recentMessages, context)
      : NO_PRE_SEARCH;

    if (step.kind === 'MISSING') {
      return retrievalResult(
        [],
        [],
        'LOW_CONFIDENCE',
        'MISSING_USER_INFORMATION',
      );
    }

    let resolved: { query: string; missingReference: boolean };
    if (step.kind === 'USE') {
      resolved = { query: step.query, missingReference: false };
      if (step.rewritten) search.rewrittenTo = step.query;
    } else {
      const askBackEnabled =
        context.isAskBackEnabled && hasOpenClarifyingAssistant(recentMessages)
          ? await context.isAskBackEnabled()
          : false;
      resolved = resolveRetrievalQuery(
        redacted,
        recentMessages,
        FOLLOW_UP.test(redacted) ? await this.entityMarkers() : undefined,
        askBackEnabled ? { askBackEnabled: true } : undefined,
      );
    }

    if (resolved.missingReference) {
      return retrievalResult(
        [],
        [],
        'LOW_CONFIDENCE',
        'MISSING_USER_INFORMATION',
      );
    }

    const query = resolved.query;

    if (query !== message.trim() && !context.oneQuestion) {
      // PII redaction alone also changes the text; only history rewrites count.
      this.decisionTrace?.note('retrieval', {
        query,
        rewritten: query !== redacted.trim(),
        ...(step.kind === 'USE' && step.rewritten ? { by: 'pre-search' } : {}),
      });
      this.logger.debug(
        logBlock('Retrieval', [
          'follow-up rewritten',
          `query=${JSON.stringify(logSafeText(query))}`,
        ]),
      );
    }

    if (!normalizeText(query)) {
      return retrievalResult([], [], 'LOW_CONFIDENCE', 'NO_SEARCH_RESULTS');
    }

    let failed = false;

    const read = async (
      label: string,
      call: () => Promise<KnowledgeItem[]> | KnowledgeItem[],
    ) => {
      try {
        return (await call()).filter((item) => this.eligible(item));
      } catch (error) {
        rethrowPendingAiUsage(error);
        rethrowInsufficientCredit(error);
        failed = true;
        this.logger.warn(
          `${label} knowledge retrieval failed (${error instanceof Error ? error.name : 'unknown error'})`,
        );
        return [];
      }
    };

    // One in-memory snapshot serves both lexical sources. Without a fresh one
    // (expired, or never loaded) the database is read as before.
    const snapshot = this.cache.snapshot();

    const cached = await read('cache', () =>
      this.patterns.findMatchesFromPatterns(
        query,
        snapshot?.patterns ?? this.cache.getAll(),
        'CACHE',
      ),
    );

    // A follow-up is not the customer's verbatim approved question.
    const directAllowed = query === message.trim() && !context.forceGrounded;
    const fastCached = directAllowed ? this.directResult(cached) : undefined;
    if (fastCached) return fastCached;

    // The snapshot holds the rows the database query would return, so a
    // successful snapshot read replaces it; a failed one falls back to the DB.
    const fresh = snapshot && !failed ? snapshot : null;
    failed = false; // A successful DB fallback recovers a cache read failure.
    const database = fresh
      ? cached
      : await read('database', () => this.patterns.findMatches(query));
    // DB is authoritative; never resurrect a stale cache candidate after a miss.
    const fastDatabase =
      directAllowed && !fresh ? this.directResult(database) : undefined;
    if (fastDatabase) return fastDatabase;

    const [micro, semantic] = await Promise.all([
      read('micro lexical', () => this.micro.findMatches(query, fresh?.micro)),
      read('semantic', () =>
        this.semantic.search(
          query,
          context,
          query === message.trim() ? context.embedding : undefined,
        ),
      ),
    ]);
    // A fact tied to another province/place must not answer this question.
    const places = fresh?.micro.map((row) => row.meta) ?? [];
    const lexical = [
      ...database,
      ...filterByPlace(micro, query, places),
    ].filter(
      (item) =>
        item.metadata?.exactMatch === true ||
        rawMetric(item, 'rawScore') >= this.lexicalNoiseFloor,
    );
    const vectors = filterByPlace(semantic, query, places).filter(
      (item) => rawMetric(item, 'vectorSimilarity') >= this.vectorNoiseFloor,
    );
    const merged = rankCandidates(lexical, vectors);
    const ranked = merged.slice(0, MAX_RETRIEVAL_CANDIDATES);
    // A missing source can hide an exception/conflict. Do not answer from a
    // partial pool while one of the required reads failed.
    if (failed)
      return retrievalResult(ranked, [], 'LOW_CONFIDENCE', 'RETRIEVAL_ERROR');

    const selected = this.selectContexts(ranked);
    // A low-ranked, unrelated candidate must not veto the evidence actually
    // used. Check selected facts and their explicitly related companions.
    const related = merged.filter((item) =>
      selected.some((chosen) => isRelated(chosen, item)),
    );
    if (
      hasConflicts([
        ...new Map(
          [...selected, ...related].map((item) => [itemKey(item), item]),
        ).values(),
      ])
    )
      return retrievalResult(
        ranked,
        [],
        'LOW_CONFIDENCE',
        'CONFLICTING_CANDIDATES',
      );
    if (!selected.length)
      return retrievalResult(
        ranked,
        [],
        'LOW_CONFIDENCE',
        'NO_USABLE_EVIDENCE',
      );
    // A shared word ranks a FAQ for "ยังอยู่ไหมคะ" too, so only an approved
    // exact question or a close vector hit is confident enough to skip the
    // BUSINESS/GENERAL classifier. Below it the candidates stay selected so a
    // BUSINESS classification can still ground its answer on them.
    // Judged on the selected evidence, not on any candidate: a strong hit that
    // is not sent to the model must not vouch for the one that is.
    const topVector = Math.max(
      0,
      ...selected.map((item) => rawMetric(item, 'vectorSimilarity')),
    );
    const confident =
      selected.some((item) => item.metadata?.exactMatch === true) ||
      topVector >= this.ragMinVectorSimilarity;
    return confident
      ? retrievalResult(ranked, selected, 'RAG')
      : retrievalResult(
          ranked,
          selected,
          'LOW_CONFIDENCE',
          'BELOW_MIN_VECTOR_SIMILARITY',
        );
  }

  /**
   * Whether the model rewrites this message before the search, and with what.
   * Everything that can decide without a call does so first: a stored exact
   * question (a bare "ราคา" is never one, see BROAD_DIRECT_QUERIES), a number
   * answering the bot's own question, and a reply to an open clarifying
   * question each keep their existing path. A failed rewrite is never an
   * error: the customer's own text is searched as before.
   */
  private async preSearch(
    message: string,
    redacted: string,
    recentMessages: readonly ChatContextMessage[],
    context: RetrievalContext,
  ): Promise<PreSearchStep> {
    const { understand } = context;
    if (!understand || context.forceGrounded) return NO_PRE_SEARCH;

    const skip = (skipReason: string): PreSearchStep => {
      this.decisionTrace?.note('classifier', {
        phase: 'PRE_SEARCH',
        skipReason,
      });
      return NO_PRE_SEARCH;
    };

    if (/^\d+(?:[.,]\d+)?$/u.test(redacted)) return skip('NUMERIC');
    if (
      hasOpenClarifyingAssistant(recentMessages) &&
      !STANDALONE_QUESTION_MARKER.test(redacted)
    ) {
      return skip('OPEN_CLARIFY');
    }

    // The same first read the search does; only an unchanged message can be DIRECT.
    if (redacted.trim() === message.trim()) {
      try {
        const snapshot = this.cache.snapshot();
        const cached = this.patterns
          .findMatchesFromPatterns(
            redacted,
            snapshot?.patterns ?? this.cache.getAll(),
            'CACHE',
          )
          .filter((item) => this.eligible(item));
        if (this.directResult(cached)) return skip('DIRECT');
      } catch {
        // The search reads it again and reports the failure.
        return skip('CACHE_ERROR');
      }
    }

    // The model call is the classifier's stage; what follows is retrieval again.
    this.decisionTrace?.enter('classifier');
    let outcome: Awaited<ReturnType<PreSearchHook>>;
    try {
      outcome = await understand(redacted);
    } finally {
      this.decisionTrace?.enter('retrieval');
    }

    if (outcome.status === 'SKIPPED') return skip(outcome.reason);
    const historyLines = outcome.history.messages.length;
    const historySource = outcome.history.source;
    if (outcome.status === 'FAILED') {
      // Not `failed`: the decision log reads that key as a failed classifier.
      this.decisionTrace?.note('classifier', {
        phase: 'PRE_SEARCH',
        preSearchFailed: true,
        failReason: outcome.reason,
        historyLines,
        historySource,
      });
      return NO_PRE_SEARCH;
    }

    const { understanding } = outcome;
    const rewritten =
      normalizeText(understanding.standaloneQuery) !== normalizeText(redacted);
    this.decisionTrace?.note('classifier', {
      phase: 'PRE_SEARCH',
      classification: understanding.classification,
      confidence: understanding.confidence,
      ambiguousReference: understanding.ambiguousReference,
      rewritten,
      historyLines,
      historySource,
    });

    if (
      understanding.ambiguousReference &&
      understanding.classification === 'BUSINESS'
    ) {
      return { kind: 'MISSING' };
    }
    return {
      kind: 'USE',
      query: rewritten ? understanding.standaloneQuery : redacted,
      rewritten,
    };
  }

  private directResult(
    items: KnowledgeItem[],
  ): KnowledgeRetrievalResult | undefined {
    const exactItems = items.filter(
      (item) => item.metadata?.exactMatch === true,
    );
    if (
      exactItems.some((item) => item.metadata?.ambiguousExact === true) ||
      hasConflicts(exactItems)
    ) {
      return retrievalResult(
        items,
        [],
        'LOW_CONFIDENCE',
        'CONFLICTING_CANDIDATES',
      );
    }
    const exact = items.filter(
      (item) =>
        item.source === 'ANSWER_PATTERN' &&
        item.metadata?.safeDirect === true &&
        item.renderMode !== 'REWRITE' &&
        // Ask-back guidance answers no question, whatever its renderMode.
        !isAskGuide(item),
    );
    if (!exact.length) return undefined;
    // Multiple complete DIRECT presets with identical content are equivalent;
    // select deterministically. REWRITE must continue through unified
    // retrieval so relevant MicroKnowledge can also ground the model call.
    const winner = exact[0];
    return retrievalResult(items, [winner], 'DIRECT');
  }

  private eligible(item: KnowledgeItem): boolean {
    return (
      item.metadata?.active === true &&
      item.metadata?.tenantId === this.scope.tenantId &&
      item.metadata?.language === this.scope.language &&
      Boolean(item.answer?.trim()) &&
      isUsableKnowledge(item) &&
      Number.isFinite(item.score)
    );
  }

  private selectContexts(items: KnowledgeItem[]): KnowledgeItem[] {
    const selected: KnowledgeItem[] = [];
    let characters = 0;
    const strongVector = (item: KnowledgeItem) =>
      rawMetric(item, 'vectorSimilarity') >= this.ragMinVectorSimilarity;
    // RRF ranks a keyword-only hit level with a semantic hit. When the top item
    // has no semantic support, anchor on the best confident vector hit instead.
    let first = items[0];
    if (first && first.metadata?.exactMatch !== true && !strongVector(first)) {
      const semantic = items
        .filter(strongVector)
        .sort(
          (a, b) =>
            rawMetric(b, 'vectorSimilarity') - rawMetric(a, 'vectorSimilarity'),
        )[0];
      if (semantic) first = semantic;
    }
    const rest = items.filter((item) => item !== first);
    const ordered = first
      ? [
          first,
          ...rest.filter((item) => isRelated(first, item)),
          ...rest.filter((item) => !isRelated(first, item)),
        ]
      : items;
    for (const item of ordered) {
      // Do not fill the remaining slots with unrelated vector neighbours. A
      // confident vector hit is not a neighbour: a second topic in the same
      // message (shipping time and packing) arrives only this way.
      // The first item is never dropped here: a keyword-only extra must cover
      // enough of the question to be worth a slot, otherwise a shared everyday
      // word fills the model's context with unrelated FAQs.
      if (
        selected.length > 0 &&
        item.metadata?.exactMatch !== true &&
        rawMetric(item, 'vectorSimilarity') === 0 &&
        lexicalCoverage(item) < this.lexicalMinCoverage
      )
        continue;
      if (
        selected.length > 0 &&
        item.metadata?.exactMatch !== true &&
        !strongVector(item) &&
        !((item.metadata?.matchTypes as string[] | undefined) ?? []).includes(
          'KEYWORD',
        ) &&
        !isRelated(selected[0], item)
      )
        continue;
      if (
        selected.some(
          (chosen) =>
            chosen.id !== item.id &&
            isRelated(chosen, item) &&
            normalizeText(chosen.answer ?? '') ===
              normalizeText(item.answer ?? ''),
        )
      )
        continue;
      const length =
        (item.title?.length ?? 0) +
        (item.content?.length ?? 0) +
        (item.answer?.length ?? 0);
      // Keep facts whole: truncating could remove an exception or negation.
      if (characters + length > MAX_RAG_EVIDENCE_CHARACTERS) continue;
      selected.push(item);
      characters += length;
      if (selected.length === MAX_RAG_CONTEXTS) break;
    }
    return selected;
  }
  /** "*" marks candidate context. The router may still choose general chat or handoff. */
  private logRetrieval(
    message: string,
    result: KnowledgeRetrievalResult,
  ): void {
    const selected = new Set(result.selectedItems.map((item) => itemKey(item)));
    const header = [
      `query=${JSON.stringify(logSafeText(message))}`,
      `route=${result.route}`,
      `match=${result.matchType}`,
      `candidates=${result.items.length}`,
      `contextCandidates=${result.selectedItems.length}`,
      `fallback=${result.fallbackReason ?? '-'}`,
      ...(result.product
        ? [
            `productMode=${result.product.plan.mode}`,
            `productStatus=${result.product.result.status}`,
            `productFailed=${result.product.failed ?? false}`,
            `productChoices=${result.product.result.choices.length}`,
          ]
        : []),
    ];
    const shown = result.items.slice(0, MAX_LOGGED_CANDIDATES);
    const candidates = shown.flatMap((item, index) => {
      const mark = selected.has(itemKey(item)) ? '*' : ' ';
      return [
        `  ${mark}#${index + 1} ${item.source}:${item.id}`,
        // RRF after rank(); the raw matcher score on the direct path.
        `       score=${item.score.toFixed(5)}`,
        `       lexical=${rawMetric(item, 'rawScore')}`,
        `       vector=${rawMetric(item, 'vectorSimilarity').toFixed(4)}`,
        `       priority=${rawMetric(item, 'priority')}`,
        `       via=${((item.metadata?.matchTypes as string[]) ?? []).join('+') || 'NONE'}`,
        `       title=${JSON.stringify(item.title ?? '')}`,
      ];
    });
    const hidden = result.items.length - shown.length;
    this.logger.debug(
      logBlock('Retrieval', [
        ...header,
        candidates.length ? 'candidates:' : null,
        ...candidates,
        hidden > 0 ? `  … +${hidden} lower-ranked candidate(s)` : null,
      ]),
    );
  }
}
