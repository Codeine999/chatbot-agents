/* eslint-disable @typescript-eslint/require-await */
// Hand-made fakes: untyped and async to match what they stand in for.
import { Logger } from '@nestjs/common';
import type {
  KnowledgeItem,
  KnowledgeRetrievalResult,
} from '../../shared/contracts/chat.types';
import { KnowledgeRetrievalService } from './knowledge-retrieval.service';
import { mergeQuestionResults, retrievalResult } from './retrieval-evidence';

const item = (
  id: string,
  answer: string,
  extra: Record<string, unknown> = {},
): KnowledgeItem => ({
  source: 'ANSWER_PATTERN',
  id,
  title: id,
  content: answer,
  answer,
  score: 1,
  metadata: { ...extra },
});

const fare = item('fare', 'ค่าโดยสารไปเชียงใหม่ 550 บาท');
const time = item('time', 'รถออกจากหมอชิตเวลา 20.00 น.');
const bags = item('bags', 'กระเป๋าฟรี 20 กิโลกรัม');
const toilet = item('toilet', 'บนรถมีห้องน้ำ');
const staff = item('staff', 'รอเจ้าหน้าที่', { intentKey: 'contact.admin' });
const weak = item('weak', 'โปรโมชันปีใหม่');

const sure = (...items: KnowledgeItem[]) =>
  retrievalResult(items, items, 'RAG');
const unsure = (...items: KnowledgeItem[]) =>
  retrievalResult(
    items,
    items,
    'LOW_CONFIDENCE',
    'BELOW_MIN_VECTOR_SIMILARITY',
  );
const ids = (result: KnowledgeRetrievalResult) =>
  result.selectedItems.map((i) => i.id);

describe('one result for several questions', () => {
  it('takes the best of each confident question first', () => {
    const merged = mergeQuestionResults(
      { ...unsure(weak), searchQuery: 'joined rewritten' },
      [sure(fare, toilet), sure(time), unsure(bags)],
    );
    expect(merged.route).toBe('RAG');
    expect(merged.fallbackReason).toBeUndefined();
    expect(ids(merged)).toEqual(['fare', 'time', 'toilet', 'weak']);
    expect(merged.searchQuery).toBe('joined rewritten');
  });

  it('puts a confident joined search before the other question rows', () => {
    const [line909, line909b, line957, guide, generic, guide2, summary] = [
      'line909',
      'line909b',
      'line957',
      'guide',
      'generic',
      'guide2',
      'summary',
    ].map((id) => item(id, id));
    const merged = mergeQuestionResults(
      sure(line909, line909b, line957, guide),
      [unsure(line909), sure(generic, guide2, summary, guide), unsure(weak)],
    );
    expect(ids(merged)).toEqual([
      'generic',
      'line909',
      'line909b',
      'line957',
      'guide',
      'guide2',
    ]);
  });

  it('leaves the joined result alone when no question is confident', () => {
    const joined = unsure(weak);
    expect(mergeQuestionResults(joined, [unsure(fare), unsure(time)])).toBe(
      joined,
    );
  });

  it('keeps a retrieval error whatever the questions found', () => {
    const joined = retrievalResult([], [], 'LOW_CONFIDENCE', 'RETRIEVAL_ERROR');
    expect(mergeQuestionResults(joined, [sure(fare)])).toBe(joined);
  });

  it.each(['CONFLICTING_CANDIDATES', 'MISSING_USER_INFORMATION'] as const)(
    'answers from confident questions when the joined search is %s',
    (reason) => {
      const joined = retrievalResult([weak], [], 'LOW_CONFIDENCE', reason);
      expect(ids(mergeQuestionResults(joined, [sure(fare)]))).toEqual(['fare']);
    },
  );

  it('leaves the talk-to-staff row out when something answers', () => {
    expect(
      ids(mergeQuestionResults(unsure(staff), [sure(staff), sure(fare)])),
    ).toEqual(['fare']);
    expect(ids(mergeQuestionResults(unsure(), [sure(staff)]))).toEqual([
      'staff',
    ]);
  });

  it("does not treat two questions' numbers as a conflict", () => {
    const a = item('a', 'ค่าตั๋ว 500 บาท', { entityKey: 'x', topicKey: 'y' });
    const b = item('b', 'ค่าตั๋ว 700 บาท', { entityKey: 'x', topicKey: 'y' });
    expect(mergeQuestionResults(unsure(), [sure(a), sure(b)]).route).toBe(
      'RAG',
    );
  });

  it('caps the items by the number of questions and the size', () => {
    const many = Array.from({ length: 9 }, (_, i) => item(`i${i}`, 'x'));
    expect(
      mergeQuestionResults(unsure(), [sure(...many), sure(fare)]).selectedItems,
    ).toHaveLength(5);
    const huge = item('huge', 'ก'.repeat(7_000));
    expect(
      ids(mergeQuestionResults(unsure(), [sure(huge), sure(fare)])),
    ).toEqual(['fare']);
  });
});

describe('searching several questions', () => {
  const found = (row: KnowledgeItem, similarity: number) => ({
    ...row,
    metadata: {
      active: true,
      tenantId: null,
      language: 'th',
      vectorSimilarity: similarity,
    },
  });

  const setup = (products?: unknown) => {
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    const semantic = jest.fn(async (query: string) => {
      if (query.includes('\n')) return [found(weak, 0.65)];
      return query.includes('ราคา') ? [found(fare, 0.9)] : [found(time, 0.9)];
    });
    const service = new KnowledgeRetrievalService(
      {
        findMatchesFromPatterns: () => [],
        findMatches: async () => [],
      } as never,
      { snapshot: () => null, getAll: () => [] } as never,
      { search: semantic } as never,
      { findMatches: async () => [] } as never,
      { get: () => undefined } as never,
      products as never,
    );
    return { service, semantic };
  };
  const questions = ['ราคาไปเชียงใหม่', 'รถออกกี่โมง'];
  const joined = questions.join('\n');

  afterEach(() => jest.restoreAllMocks());

  it('searches the joined text and each question', async () => {
    const { service, semantic } = setup();
    const result = await service.retrieve(joined, { questions });
    expect(semantic.mock.calls.map((c) => c[0])).toEqual([
      joined,
      ...questions,
    ]);
    expect(result.route).toBe('RAG');
    expect(ids(result)).toEqual(['fare', 'time', 'weak']);
  });

  it('searches once without questions', async () => {
    const { service, semantic } = setup();
    const result = await service.retrieve(joined, {});
    expect(semantic).toHaveBeenCalledTimes(1);
    expect(result.route).toBe('LOW_CONFIDENCE');
  });

  it('keeps the product policy search to its own text', async () => {
    const { service, semantic } = setup({
      retrieveProduct: async (
        _: string,
        __: unknown,
        policy: (query: string) => Promise<unknown>,
      ) => policy('นโยบายคืนตั๋ว'),
    });
    await service.retrieve(joined, { questions });
    expect(semantic).toHaveBeenCalledTimes(1);
  });
});
