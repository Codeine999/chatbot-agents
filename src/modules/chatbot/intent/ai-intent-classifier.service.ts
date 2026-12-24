import { rethrowPendingAiUsage } from '../../usage/billing/pending-ai-usage.error';
import { rethrowInsufficientCredit } from '../../usage/credit-point/insufficient-credit.exception';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsersAiProviderService } from '../../ai/users-ai-provider.service';
import { AiBudgetService } from '../../usage/rate-limit/ai-budget.service';
import {
  AiRequestContext,
  LowConfidenceAnalysis,
  PreSearchFailReason,
  PreSearchUnderstanding,
} from '../../../shared/contracts/chat.types';
import { z } from 'zod';
import { toAiProviderMessages } from '../../ai/prompt/ai-provider-context';
import { stripJsonCodeFence } from '../../../utils/json.utils';
import { PrismaService } from '../../../prisma/prisma.service';
import { aiSettingTenantId } from '../../ai/ai-setting/ai-setting-config';
import {
  LOW_CONFIDENCE_CLASSIFIER_SYSTEM_INSTRUCTION,
  lowConfidenceClassifierPrompt,
} from './low-confidence-classifier.prompt';
import {
  PRE_SEARCH_UNDERSTANDING_JSON_SCHEMA,
  PRE_SEARCH_UNDERSTANDING_SYSTEM_INSTRUCTION,
  preSearchUnderstandingPrompt,
} from './pre-search-understanding.prompt';

const LOW_CONFIDENCE_FALLBACK: LowConfidenceAnalysis = {
  classification: 'BUSINESS',
  confidence: 0,
  failed: true,
};

/** Bounds the operator description so it stays a small classification hint. */
const BUSINESS_CONTEXT_MAX_CHARS = 1000;

/** A rewrite longer than this is not a search query; it is dropped, not cut. */
const STANDALONE_QUERY_MAX_CHARS = 300;
const MAX_SUB_QUESTIONS = 3;

/**
 * Reasoning tokens count against the cap and the lowest effort is still some
 * thinking, so the cap is well above the ~60 tokens of JSON actually written.
 */
const PRE_SEARCH_MAX_OUTPUT_TOKENS = 600;
/** The customer is waiting and the raw search is a safe way out: fail fast. */
export const PRE_SEARCH_TIMEOUT_MS = 6000;

export type PreSearchResult =
  | Readonly<{ status: 'OK'; understanding: PreSearchUnderstanding }>
  | Readonly<{ status: 'FAILED'; reason: PreSearchFailReason }>;

const PRE_SEARCH_OUTPUT_SCHEMA = z
  .object({
    classification: z.enum(['BUSINESS', 'GENERAL']),
    confidence: z.number().min(0).max(1),
    standaloneQuery: z.string(),
    ambiguousReference: z.boolean(),
  })
  .strict();

@Injectable()
export class AiIntentClassifierService {
  private readonly logger = new Logger(AiIntentClassifierService.name);
  private readonly tenantId: string | null;

  constructor(
    private readonly aiBudgetService: AiBudgetService,
    private readonly usersAiProviderService: UsersAiProviderService,
    // Optional so callers without the active AiSetting classify as before.
    @Optional() private readonly prisma?: PrismaService,
    @Optional() config?: ConfigService,
  ) {
    this.tenantId = config ? aiSettingTenantId(config) : null;
  }

  async classifyLowConfidence(
    input: string,
    context: AiRequestContext = {},
  ): Promise<LowConfidenceAnalysis> {
    if (!(await this.aiBudgetService.tryConsume(context.userId))) {
      return LOW_CONFIDENCE_FALLBACK;
    }

    try {
      const businessContext = await this.loadBusinessContext();
      const response = await this.usersAiProviderService.generate(
        {
          systemInstruction: LOW_CONFIDENCE_CLASSIFIER_SYSTEM_INSTRUCTION,
          cacheableSystemPrefixLength:
            LOW_CONFIDENCE_CLASSIFIER_SYSTEM_INSTRUCTION.length,
          messages: toAiProviderMessages(
            context.recentMessages ?? [],
            lowConfidenceClassifierPrompt(
              input,
              businessContext,
              context.roomState,
            ),
          ),
          temperature: 0.1,
          maxOutputTokens: 1000,
          reasoningEffort: 'low',
        },
        context,
      );
      if (response.finishReason === 'length')
        this.logger.warn(
          'low-confidence classification hit the output token cap',
        );
      const parsed: unknown = JSON.parse(
        stripJsonCodeFence(response.text.trim()),
      );

      const analysis = z
        .object({
          classification: z.enum(['BUSINESS', 'GENERAL']),
          confidence: z.number().min(0).max(1),
          reason: z.string().max(500).optional(),
          // Search aids only: a malformed one is dropped and never fails the
          // classification itself.
          standaloneQuery: z.string().optional().catch(undefined),
          questions: z.array(z.string()).optional().catch(undefined),
        })
        .strict()
        .parse(parsed);
      const standaloneQuery = analysis.standaloneQuery?.trim();
      const questions = (analysis.questions ?? [])
        .map((question) => question.trim())
        .filter(Boolean)
        .slice(0, MAX_SUB_QUESTIONS);

      return {
        classification: analysis.classification,
        confidence: analysis.confidence,
        ...(analysis.reason ? { reason: analysis.reason } : {}),
        ...(standaloneQuery &&
        standaloneQuery.length <= STANDALONE_QUERY_MAX_CHARS
          ? { standaloneQuery }
          : {}),
        ...(questions.length ? { questions } : {}),
      };
    } catch (error) {
      rethrowPendingAiUsage(error);
      rethrowInsufficientCredit(error);
      this.logger.warn(
        `low-confidence BUSINESS/GENERAL classification failed: ` +
          `${
            error instanceof z.ZodError
              ? error.issues
                  .map(
                    (issue) =>
                      `${issue.path.join('.') || 'root'}: ${issue.message}`,
                  )
                  .join('; ')
              : String(error)
          }`,
      );
      return LOW_CONFIDENCE_FALLBACK;
    }
  }

  /**
   * Before the search: rewrites the latest message so it can be searched
   * alone and classifies it, from the room's history (`recentMessages`).
   * One call, and a failure only means "search the customer's own text":
   * budget, provider, timeout and bad output all return FAILED. Only a credit
   * or pending-usage error is thrown, as everywhere else.
   */
  async understandBeforeSearch(
    input: string,
    context: AiRequestContext = {},
  ): Promise<PreSearchResult> {
    if (!(await this.aiBudgetService.tryConsume(context.userId))) {
      return { status: 'FAILED', reason: 'BUDGET' };
    }

    const startedAt = Date.now();
    try {
      const businessContext = await this.loadBusinessContext();
      const response = await this.usersAiProviderService.generate(
        {
          systemInstruction: PRE_SEARCH_UNDERSTANDING_SYSTEM_INSTRUCTION,
          cacheableSystemPrefixLength:
            PRE_SEARCH_UNDERSTANDING_SYSTEM_INSTRUCTION.length,
          messages: toAiProviderMessages(
            context.recentMessages ?? [],
            preSearchUnderstandingPrompt(
              input,
              businessContext,
              context.roomState?.waitingForStaff === true,
            ),
          ),
          // Not every model is sent it (see the OpenRouter adapter); the prompt
          // and the schema are what keep the output steady.
          temperature: 0,
          maxOutputTokens: PRE_SEARCH_MAX_OUTPUT_TOKENS,
          reasoningEffort: 'low',
          responseJsonSchema: PRE_SEARCH_UNDERSTANDING_JSON_SCHEMA,
          timeoutMs: PRE_SEARCH_TIMEOUT_MS,
        },
        context,
      );
      if (response.finishReason === 'length') {
        this.logger.warn('pre-search understanding hit the output token cap');
        return { status: 'FAILED', reason: 'LENGTH' };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(stripJsonCodeFence(response.text.trim()));
      } catch {
        return { status: 'FAILED', reason: 'PARSE' };
      }
      const analysis = PRE_SEARCH_OUTPUT_SCHEMA.safeParse(parsed);
      if (!analysis.success) {
        this.logger.warn(
          `pre-search understanding rejected: ${analysis.error.issues
            .map(
              (issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`,
            )
            .join('; ')}`,
        );
        return { status: 'FAILED', reason: 'PARSE' };
      }

      const standaloneQuery = analysis.data.standaloneQuery.trim();
      if (!standaloneQuery) return { status: 'FAILED', reason: 'EMPTY' };
      if (standaloneQuery.length > STANDALONE_QUERY_MAX_CHARS) {
        return { status: 'FAILED', reason: 'TOO_LONG' };
      }

      return {
        status: 'OK',
        understanding: {
          classification: analysis.data.classification,
          confidence: analysis.data.confidence,
          standaloneQuery,
          ambiguousReference: analysis.data.ambiguousReference,
        },
      };
    } catch (error) {
      rethrowPendingAiUsage(error);
      rethrowInsufficientCredit(error);
      // The adapters hide the cause of a transient error, so a call that ran
      // as long as its timeout is reported as one. Only the trace reads this.
      const timedOut = Date.now() - startedAt >= PRE_SEARCH_TIMEOUT_MS - 250;
      this.logger.warn(
        `pre-search understanding failed (${timedOut ? 'timeout' : 'provider'}): ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
      return { status: 'FAILED', reason: timedOut ? 'TIMEOUT' : 'PROVIDER' };
    }
  }

  /**
   * The active AiSetting's ownerPrompt tells the classifier what the business
   * sells, so "which herb helps back pain" is not mistaken for general advice.
   * A lookup failure only drops the hint; classification still runs.
   */
  private async loadBusinessContext(): Promise<string | undefined> {
    if (!this.prisma) return undefined;

    try {
      const setting = await this.prisma.aiSetting.findFirst({
        where: { active: true, tenantId: this.tenantId },
        orderBy: { updatedAt: 'desc' },
        select: { ownerPrompt: true },
      });

      return (
        setting?.ownerPrompt?.trim().slice(0, BUSINESS_CONTEXT_MAX_CHARS) ||
        undefined
      );
    } catch (error) {
      this.logger.warn(
        `business context for classification unavailable: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return undefined;
    }
  }
}
