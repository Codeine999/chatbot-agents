import { z } from 'zod';
import { HANDOFF_DRAFT_JSON_SCHEMA } from '../fallback/fallback-text';

const declined = {
  askedAbout: z.string().optional(),
  directlyAnswered: z.boolean().optional(),
  answer: z.string().optional(),
  evidenceIds: z.array(z.string()).optional(),
  unanswered: z.array(z.string()).optional(),
};

export const groundedResponseSchema = z.discriminatedUnion('decision', [
  z.object({
    askedAbout: z.string().optional(),
    directlyAnswered: z.boolean(),
    decision: z.literal('ANSWER'),
    answer: z.string().trim().min(1),
    evidenceIds: z.array(z.string()).min(1),
    /** Questions in the message that the evidence does not answer. */
    unanswered: z.array(z.string()).optional(),
  }),
  z.object({ ...declined, decision: z.literal('INSUFFICIENT_CONTEXT') }),
  // Small talk that reached grounding on a chance vector hit.
  z.object({ ...declined, decision: z.literal('NOT_BUSINESS') }),
]);

// Provider syntax enforcement complements the stricter citation checks below.
// askedAbout/directlyAnswered come first so the model judges coverage before
// it writes an answer; a related substitute must not pass as the answer.
// Strict mode needs every property listed in `required`.
export const GROUNDED_JSON_SCHEMA = {
  type: 'object',
  properties: {
    askedAbout: { type: 'string' },
    directlyAnswered: { type: 'boolean' },
    decision: {
      type: 'string',
      enum: ['ANSWER', 'INSUFFICIENT_CONTEXT', 'NOT_BUSINESS'],
    },
    answer: { type: 'string' },
    evidenceIds: { type: 'array', items: { type: 'string' } },
    unanswered: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'askedAbout',
    'directlyAnswered',
    'decision',
    'answer',
    'evidenceIds',
    'unanswered',
  ],
  additionalProperties: false,
} as const;

export type GroundedResponse = z.infer<typeof groundedResponseSchema>;

/**
 * Extended grounded schema used only when Ask-Back is active (`shadow` or `on`).
 * `ask` is ignored (`z.unknown().optional()`) on non-NEED_INFO decisions so a
 * valid ANSWER never fails parsing because of stray text in `ask`. Length and
 * grounding checks for `ask` live in `AskBackValidator`.
 */
const ignoredAsk = z.unknown().optional();

const askBackDeclined = {
  ...declined,
  ask: ignoredAsk,
};

export const askBackGroundedResponseSchema = z.discriminatedUnion('decision', [
  z.object({
    askedAbout: z.string().optional(),
    directlyAnswered: z.boolean(),
    decision: z.literal('ANSWER'),
    answer: z.string().trim().min(1),
    evidenceIds: z.array(z.string()).min(1),
    unanswered: z.array(z.string()).optional(),
    ask: ignoredAsk,
  }),
  z.object({
    askedAbout: z.string().optional(),
    directlyAnswered: z.boolean().optional(),
    decision: z.literal('NEED_INFO'),
    answer: z.string().optional(),
    evidenceIds: z.array(z.string()).default([]),
    unanswered: z.array(z.string()).optional(),
    ask: z.object({
      question: z.string().trim().min(1),
      missing: z.array(z.string()).default([]),
      options: z.array(z.string()).default([]),
    }),
  }),
  z.object({ ...askBackDeclined, decision: z.literal('CONFLICT') }),
  z.object({ ...askBackDeclined, decision: z.literal('INSUFFICIENT_CONTEXT') }),
  z.object({ ...askBackDeclined, decision: z.literal('NOT_BUSINESS') }),
]);

export const ASK_BACK_GROUNDED_JSON_SCHEMA = {
  type: 'object',
  properties: {
    askedAbout: { type: 'string' },
    directlyAnswered: { type: 'boolean' },
    decision: {
      type: 'string',
      enum: [
        'ANSWER',
        'NEED_INFO',
        'CONFLICT',
        'INSUFFICIENT_CONTEXT',
        'NOT_BUSINESS',
      ],
    },
    answer: { type: 'string' },
    evidenceIds: { type: 'array', items: { type: 'string' } },
    unanswered: { type: 'array', items: { type: 'string' } },
    ask: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        missing: { type: 'array', items: { type: 'string' } },
        options: { type: 'array', items: { type: 'string' } },
      },
      required: ['question', 'missing', 'options'],
      additionalProperties: false,
    },
  },
  required: [
    'askedAbout',
    'directlyAnswered',
    'decision',
    'answer',
    'evidenceIds',
    'unanswered',
    'ask',
  ],
  additionalProperties: false,
} as const;

export type AskBackGroundedResponse = z.infer<
  typeof askBackGroundedResponseSchema
>;

/** The same contracts plus the handoff text, used with contextual fallback. */
export function withHandoffSchema<
  T extends {
    properties: Record<string, unknown>;
    required: readonly string[];
  },
>(schema: T) {
  return {
    ...schema,
    properties: {
      ...schema.properties,
      handoff: HANDOFF_DRAFT_JSON_SCHEMA,
    },
    required: [...schema.required, 'handoff'],
  };
}
