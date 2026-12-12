import type { RouteDecision } from '../../../shared/contracts/chat.types';
import {
  DECISION_ANSWER_TYPES,
  type DecisionTraceState,
} from '../types/decision-log.types';
import { answerType } from './decision-log.builder';

const clarifyTurn = (
  mode: string,
): Pick<DecisionTraceState, 'meta' | 'route' | 'retrieval' | 'answer'> => ({
  meta: {
    channel: 'LINE',
    eventId: 'e1',
    userId: 'U1',
    messageType: 'text',
  },
  route: { action: 'CLARIFY' } as RouteDecision,
  answer: { mode },
});

describe('answerType for a clarify turn', () => {
  it('a reply written by the model is its own type', () => {
    expect(answerType(clarifyTurn('CLARIFY'))).toBe('CLARIFY');
  });

  it('a clarify turn that handed off to staff counts as a handoff', () => {
    expect(answerType(clarifyTurn('CLARIFY_HANDOFF'))).toBe('HANDOFF');
  });

  it('the fixed clarify text stays a rule', () => {
    expect(answerType(clarifyTurn('CLARIFY_TEMPLATE'))).toBe('RULE');
  });

  it('the query filter accepts the new type', () => {
    expect(DECISION_ANSWER_TYPES).toContain('CLARIFY');
  });
});
