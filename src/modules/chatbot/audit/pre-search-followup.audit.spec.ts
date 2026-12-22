/**
 * Audit: a follow-up ("ราคา" after a question about a place) is made
 * searchable from the room's history BEFORE the knowledge search, and the
 * answer model reads the same history. Thai, through the real router,
 * retrieval, classifier and answer services; only the provider is scripted.
 */
import { buildHarness, pattern, vector } from './core-chat.harness';
import type { ConversationLine } from '../context/conversation-history.service';
import type { AiGenerateRequest } from '../../../ai-provider/types/ai-provider.types';

const REWRITTEN = 'ค่าโดยสารรถกรุงเทพไปภูเก็ตเท่าไหร่';
const FARE_ID = 'fare-phuket';

const fare = pattern({
  id: FARE_ID,
  title: 'ค่าโดยสารกรุงเทพ–ภูเก็ต',
  keywords: ['ค่าโดยสาร', 'ภูเก็ต'],
  answer: 'ค่าโดยสารกรุงเทพ–ภูเก็ต 650 บาทครับ',
  renderMode: 'REWRITE',
});
const fareVector = vector({
  id: FARE_ID,
  title: fare.title,
  answer: fare.answer,
  score: 0.82,
  renderMode: 'rewrite',
});

// The earlier turn fell back, so Redis never kept it: only the database has it.
const stored: ConversationLine[] = [
  { speaker: 'customer', text: 'รถไปภูเก็ตมีรอบไหนบ้าง', at: 1 },
  { speaker: 'bot', text: 'ขออภัยค่ะ เดี๋ยวแอดมินมาดูแลให้นะคะ', at: 2 },
];

const understandReply = JSON.stringify({
  classification: 'BUSINESS',
  confidence: 0.9,
  standaloneQuery: REWRITTEN,
  ambiguousReference: false,
});

const ask = (text: string) => ({
  userId: 'U1',
  text,
  conversationId: 'c1',
  turnId: 't2',
});

function scenario(flag: 'on' | 'off') {
  const recent = jest.fn().mockResolvedValue(stored);
  const harness = buildHarness({
    env: {
      KNOWLEDGE_QUERY_REWRITE: flag,
      // Production gate: a match under 0.75 is "not confident".
      KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY: '0.75',
    },
    patterns: [fare],
    patternVectors: [fareVector],
    generations:
      flag === 'on'
        ? [understandReply, 'ค่าโดยสาร 650 บาทครับ']
        : ['ค่าโดยสาร 650 บาทครับ'],
    history: { recent },
  });
  const requests = () =>
    harness.spies.generate.mock.calls.map(
      ([request]) => request as unknown as AiGenerateRequest,
    );
  const embedded = () =>
    (harness.spies.embedQuery.mock.calls as unknown as unknown[][]).map(
      ([text]) => text,
    );
  return { harness, recent, requests, embedded };
}

describe('Follow-up question, rewritten before the search', () => {
  it('searches and embeds the rewritten question, not the bare "ราคา"', async () => {
    const { harness, embedded, recent } = scenario('on');

    const response = await harness.chatbot.handleTextMessage(ask('ราคา'));

    expect(embedded()).toEqual([REWRITTEN]);
    expect(response).toMatchObject({
      source: 'KNOWLEDGE',
      text: 'ค่าโดยสาร 650 บาทครับ',
    });
    expect(recent).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'c1',
        turnId: 't2',
        windowMs: 1_800_000,
        maxLines: 6,
      }),
    );
  });

  it('costs one call to understand and one to answer, never a classifier on top', async () => {
    const { harness, requests } = scenario('on');

    await harness.chatbot.handleTextMessage(ask('ราคา'));

    const [first, second] = requests();
    expect(requests()).toHaveLength(2);
    expect(first.systemInstruction).toContain('prepare the latest message');
    expect(first.timeoutMs).toBe(6000);
    expect(second.systemInstruction).not.toContain(
      'prepare the latest message',
    );
  });

  it('the answer model reads the same history the rewrite read, though Redis never kept it', async () => {
    const { harness, requests } = scenario('on');

    await harness.chatbot.handleTextMessage(ask('ราคา'));

    const answer = requests()[1];
    expect(
      answer.messages.map((message) => [message.role, message.text]),
    ).toEqual([
      ['user', 'รถไปภูเก็ตมีรอบไหนบ้าง'],
      ['assistant', expect.stringContaining('แอดมินมาดูแล')],
      ['user', 'ราคา'],
    ]);
  });

  it('flag off: today exactly - embeds "ราคา", one call, no database history', async () => {
    const { harness, embedded, requests, recent } = scenario('off');

    await harness.chatbot.handleTextMessage(ask('ราคา'));

    expect(embedded()).toEqual(['ราคา']);
    expect(requests()).toHaveLength(1);
    expect(requests()[0].messages.map((message) => message.text)).toEqual([
      'ราคา',
    ]);
    expect(recent).not.toHaveBeenCalled();
  });

  it('the model fails: the customer text is searched as before and the turn still answers', async () => {
    const recent = jest.fn().mockResolvedValue(stored);
    const harness = buildHarness({
      env: {
        KNOWLEDGE_QUERY_REWRITE: 'on',
        KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY: '0.75',
      },
      patterns: [fare],
      patternVectors: [fareVector],
      generations: ['not json at all', 'ค่าโดยสาร 650 บาทครับ'],
      history: { recent },
    });

    const response = await harness.chatbot.handleTextMessage(ask('ราคา'));

    expect(harness.spies.embedQuery).toHaveBeenCalledTimes(1);
    expect(
      (harness.spies.embedQuery.mock.calls as unknown as unknown[][])[0][0],
    ).toBe('ราคา');
    expect(response.source).toBe('KNOWLEDGE');
  });
});
