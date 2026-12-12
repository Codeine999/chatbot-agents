import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { answerPatternChanges } from '../../admin/knowledge/dto/admin-answer-pattern.dto';
import { microKnowledgeChanges } from '../../admin/knowledge/dto/admin-micro-knowledge.dto';
import { checkKeywordEdits } from '../../admin/knowledge/dto/knowledge-update.refine';
import { blank, instant, optional } from '../dto/decision-log-query.dto';

export const KNOWLEDGE_TYPES = ['ANSWER_PATTERN', 'MICRO_KNOWLEDGE'] as const;
export type KnowledgeType = (typeof KNOWLEDGE_TYPES)[number];

/** OPEN = not reviewed yet (stored as null). */
export const REVIEW_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Channels that can send a customer question (DecisionLog.channel values). */
const QUESTION_CHANNELS = ['LINE', 'FACEBOOK', 'APPLICATION'] as const;

export class ListUnansweredQuestionsQueryDto extends createZodDto(
  z.object({
    status: z.preprocess(
      blank,
      z.enum([...REVIEW_STATUSES, 'ALL']).default('OPEN'),
    ),
    channel: optional(z.enum(QUESTION_CHANNELS)),
    from: optional(instant),
    to: optional(instant),
    /** Part of the customer's text, case-insensitive. */
    q: optional(z.string().trim().min(1).max(200)),
    fallbackReason: optional(z.string().trim().min(1).max(60)),
    /** Rows strictly older than this row id (keyset pagination). */
    cursor: optional(z.string().uuid()),
    limit: z.preprocess(
      blank,
      z.coerce.number().int().min(1).max(100).default(20),
    ),
  }),
) {}

/**
 * The body of PATCH /api/admin/knowledge-patterns/:id, except that it may be
 * empty: adding the question to the row is a change on its own.
 */
export class AttachToAnswerPatternDto extends createZodDto(
  answerPatternChanges.superRefine(checkKeywordEdits),
) {}

/** The body of PATCH /api/admin/knowledge-micro/:id; may be empty (as above). */
export class AttachToMicroKnowledgeDto extends createZodDto(
  microKnowledgeChanges.superRefine(checkKeywordEdits),
) {}

/** DISMISSED: nothing to add (spam, not a question). OPEN: undo a review. */
export class UpdateQuestionReviewDto extends createZodDto(
  z.object({ status: z.enum(['OPEN', 'DISMISSED']) }).strict(),
) {}

export class UnansweredQuestionIdParamDto extends createZodDto(
  z.object({ id: z.string().uuid() }).strict(),
) {}

export class UnansweredQuestionKnowledgeParamDto extends createZodDto(
  z.object({ id: z.string().uuid(), knowledgeId: z.string().uuid() }).strict(),
) {}
