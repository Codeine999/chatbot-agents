import { KnowledgeRetrievalService } from '../knowledge-retrieval.service';
import type { AnswerPatternService } from '../answer-pattern.service';
import type { AnswerPatternCacheService } from '../answer-pattern-cache.service';
import type { MicroKnowledgeService } from '../micro-knowledge.service';
import type { SemanticSearchService } from '../semantic-search.service';
import type { ProductRetrievalService } from '../../products/rag/product-retrieval.service';
import type { DecisionTraceService } from '../../decision-log/decision-trace.service';
import { InsufficientCreditException } from '../../usage/credit-point/insufficient-credit.exception';
import type {
  ChatContextMessage,
  KnowledgeItem,
  KnowledgeRetrievalResult,
  PreSearchHistory,
  PreSearchOutcome,
} from '../../../shared/contracts/chat.types';
import { configStub, makeItem, userMessage } from './knowledge.fixtures';

const REWRITTEN = 'ค่าโดยสารรถกรุงเทพไปภูเก็ตเท่าไหร่';
const HISTORY: PreSearchHistory = {
  source: 'DATABASE',
  messages: [userMessage('รถไปภูเก็ตมีรอบไหนบ้าง')],
};

const ok = (
  standaloneQuery: string,
  extra: Partial<{
    classification: 'BUSINESS' | 'GENERAL';
    ambiguousReference: boolean;
  }> = {},
): PreSearchOutcome => ({
  status: 'OK',
  history: HISTORY,
  understanding: {
    classification: 'BUSINESS',
    confidence: 0.9,
    standaloneQuery,
    ambiguousReference: false,
    ...extra,
  },
});

const clarifying = (): ChatContextMessage => ({
  role: 'assistant',
  text: 'หมายถึงเส้นทางไหนคะ',
  source: 'AI',
  createdAt: 0,
  clarifying: true,
});

function make(
  options: {
    cache?: KnowledgeItem[];
    semantic?: KnowledgeItem[];
    products?: Partial<ProductRetrievalService>;
  } = {},
) {
  const cacheMatches = jest.fn().mockReturnValue(options.cache ?? []);
  const databaseMatches = jest.fn().mockResolvedValue([]);
  const microMatches = jest.fn().mockResolvedValue([]);
  const semanticSearch = jest.fn().mockResolvedValue(options.semantic ?? []);
  const trace = {
    enter: jest.fn<void, [string]>(),
    note: jest.fn<void, [string, Record<string, unknown>]>(),
    retrieval: jest.fn(),
  };
  const service = new KnowledgeRetrievalService(
    {
      findMatchesFromPatterns: cacheMatches,
      findMatches: databaseMatches,
    } as unknown as AnswerPatternService,
    {
      getAll: jest.fn().mockReturnValue([]),
      snapshot: () => null,
    } as unknown as AnswerPatternCacheService,
    { search: semanticSearch } as unknown as SemanticSearchService,
    { findMatches: microMatches } as unknown as MicroKnowledgeService,
    configStub(),
    options.products as ProductRetrievalService | undefined,
    trace as unknown as DecisionTraceService,
  );
  return { service, cacheMatches, semanticSearch, trace };
}

const confident = (id = 'row') =>
  makeItem({ id, metadata: { vectorSimilarity: 0.9 } });

describe('KnowledgeRetrievalService — เขียนคำถามใหม่ก่อนค้น', () => {
  it('ไม่มี hook (flag ปิด) = ค้นด้วยข้อความดิบเหมือนเดิมทุกอย่าง และไม่มี searchQuery', async () => {
    const { service, cacheMatches, trace } = make({ semantic: [confident()] });

    const result = await service.retrieve('ราคา', {
      recentMessages: [userMessage('รถไปภูเก็ตมีรอบไหนบ้าง')],
    });

    expect(cacheMatches).toHaveBeenCalledWith(
      'ราคา',
      expect.anything(),
      'CACHE',
    );
    expect(result.searchQuery).toBeUndefined();
    expect(trace.note).not.toHaveBeenCalledWith(
      'classifier',
      expect.objectContaining({ phase: 'PRE_SEARCH' }),
    );
  });

  it('ภูเก็ต → "ราคา": ค้นด้วยคำถามที่เขียนใหม่ ไม่ใช่คำว่า "ราคา" และห้ามตอบตรง', async () => {
    const { service, cacheMatches, semanticSearch } = make({
      semantic: [confident('phuket-fare')],
    });
    // The raw message has no exact FAQ. A stored FAQ matches the rewritten
    // words, but a DIRECT preset is only for what the customer typed.
    cacheMatches.mockImplementation((query: string) =>
      query === REWRITTEN
        ? [
            makeItem({
              id: 'faq',
              metadata: { safeDirect: true, exactMatch: true },
            }),
          ]
        : [],
    );
    const understand = jest.fn().mockResolvedValue(ok(REWRITTEN));

    const result = await service.retrieve('ราคา', {
      recentMessages: [],
      understand,
    });

    expect(understand).toHaveBeenCalledTimes(1);
    expect(cacheMatches).toHaveBeenCalledWith(
      REWRITTEN,
      expect.anything(),
      'CACHE',
    );
    // The embedding is made for the rewritten question, never reused from the raw one.
    expect(semanticSearch).toHaveBeenCalledWith(
      REWRITTEN,
      expect.anything(),
      undefined,
    );
    expect(result.searchQuery).toBe(REWRITTEN);
    expect(result.route).not.toBe('DIRECT');
  });

  it('คำถามที่ครบในตัวและตรง FAQ เป๊ะ ตอบตรงโดยไม่เรียกโมเดลเลย', async () => {
    const { service } = make({
      cache: [
        makeItem({
          id: 'faq',
          metadata: { safeDirect: true, exactMatch: true },
        }),
      ],
    });
    const understand = jest.fn();

    const result = await service.retrieve('ส่งฟรีไหม', { understand });

    expect(result.route).toBe('DIRECT');
    expect(understand).not.toHaveBeenCalled();
  });

  it('ข้อความที่ไม่ตรง FAQ ตรงตัว (เช่น "ราคา" คำเดียว) ต้องเรียก hook', async () => {
    const { service } = make();
    const understand = jest.fn().mockResolvedValue(ok('ราคา'));

    await service.retrieve('ราคา', { understand });

    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('ตัวเลขล้วน: ไม่เรียก hook ใช้ตัวเติมแบบกฎเดิม', async () => {
    const { service, cacheMatches, trace } = make();
    const understand = jest.fn();

    await service.retrieve('2', {
      understand,
      recentMessages: [
        userMessage('ขอโปรโมชันรุ่น A'),
        { ...clarifying(), clarifying: undefined, text: 'กี่ชิ้นคะ' },
      ],
    });

    expect(understand).not.toHaveBeenCalled();
    expect(cacheMatches).toHaveBeenCalledWith(
      'ขอโปรโมชันรุ่น A\n2',
      expect.anything(),
      'CACHE',
    );
    expect(trace.note).toHaveBeenCalledWith('classifier', {
      phase: 'PRE_SEARCH',
      skipReason: 'NUMERIC',
    });
  });

  it('บอทเพิ่งถามกลับ และลูกค้าตอบสั้น ๆ ไม่มีเครื่องหมายคำถาม: ไม่เรียก hook', async () => {
    const { service, trace } = make();
    const understand = jest.fn();

    await service.retrieve('กรุงเทพ', {
      understand,
      recentMessages: [userMessage('ราคา'), clarifying()],
    });

    expect(understand).not.toHaveBeenCalled();
    expect(trace.note).toHaveBeenCalledWith('classifier', {
      phase: 'PRE_SEARCH',
      skipReason: 'OPEN_CLARIFY',
    });
  });

  it('บอทเพิ่งถามกลับ แต่ลูกค้าถามคำถามใหม่ (มีคำถาม): เรียก hook', async () => {
    const { service } = make();
    const understand = jest.fn().mockResolvedValue(ok('รถไปเชียงใหม่กี่โมง'));

    await service.retrieve('รถไปเชียงใหม่กี่โมง', {
      understand,
      recentMessages: [userMessage('ราคา'), clarifying()],
    });

    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('โมเดลคืนข้อความเดิม: ค้นด้วยข้อความดิบ ข้ามตัวเติมแบบกฎ และไม่มี searchQuery', async () => {
    const { service, cacheMatches } = make({ semantic: [confident()] });
    // "อันนี้ราคาเท่าไร" alone would be MISSING_USER_INFORMATION in the resolver.
    const understand = jest.fn().mockResolvedValue(ok('อันนี้ราคาเท่าไร'));

    const result = await service.retrieve('อันนี้ราคาเท่าไร', { understand });

    expect(result.fallbackReason).toBeUndefined();
    expect(cacheMatches).toHaveBeenCalledWith(
      'อันนี้ราคาเท่าไร',
      expect.anything(),
      'CACHE',
    );
    expect(result.searchQuery).toBeUndefined();
  });

  it('อ้างถึงสิ่งเดียวแต่ประวัติมีหลายสิ่ง: ถามกลับ ไม่ค้น', async () => {
    const { service, cacheMatches, semanticSearch } = make();
    const understand = jest
      .fn()
      .mockResolvedValue(ok('อันนั้นออกกี่โมง', { ambiguousReference: true }));

    const result = await service.retrieve('อันนั้นออกกี่โมง', { understand });

    expect(result).toMatchObject({
      route: 'LOW_CONFIDENCE',
      fallbackReason: 'MISSING_USER_INFORMATION',
    });
    expect(semanticSearch).not.toHaveBeenCalled();
    // Only the DIRECT pre-check read the cache.
    expect(cacheMatches).toHaveBeenCalledTimes(1);
  });

  it('GENERAL ที่กำกวม ไม่ถามกลับ (กำกวมใช้กับคำถามธุรกิจเท่านั้น)', async () => {
    const { service } = make({ semantic: [confident()] });
    const understand = jest.fn().mockResolvedValue(
      ok('ขอบคุณค่ะ', {
        classification: 'GENERAL',
        ambiguousReference: true,
      }),
    );

    const result = await service.retrieve('ขอบคุณค่ะ', { understand });

    expect(result.fallbackReason).not.toBe('MISSING_USER_INFORMATION');
  });

  it('ไม่มีประวัติ (SKIPPED): ค้นด้วยข้อความดิบผ่านตัวเติมแบบกฎ', async () => {
    const { service, trace } = make();
    const understand = jest
      .fn()
      .mockResolvedValue({ status: 'SKIPPED', reason: 'NO_HISTORY' });

    const result = await service.retrieve('อันนี้ราคาเท่าไร', { understand });

    // The resolver still runs: nothing to fill it from means "ask which one".
    expect(result.fallbackReason).toBe('MISSING_USER_INFORMATION');
    expect(trace.note).toHaveBeenCalledWith('classifier', {
      phase: 'PRE_SEARCH',
      skipReason: 'NO_HISTORY',
    });
  });

  it('โมเดลพัง (FAILED): กลับไปทางเดิมทั้งหมด และ trace ใช้ preSearchFailed ไม่ใช่ failed', async () => {
    const { service, trace } = make();
    const understand = jest.fn().mockResolvedValue({
      status: 'FAILED',
      reason: 'TIMEOUT',
      history: HISTORY,
    } satisfies PreSearchOutcome);

    const result = await service.retrieve('อันนี้ราคาเท่าไร', { understand });

    expect(result.fallbackReason).toBe('MISSING_USER_INFORMATION');
    const note = trace.note.mock.calls.find(
      ([stage, data]) => stage === 'classifier' && data.preSearchFailed,
    );
    expect(note?.[1]).toMatchObject({
      phase: 'PRE_SEARCH',
      preSearchFailed: true,
      failReason: 'TIMEOUT',
    });
    // The decision log reads `failed: true` under "classifier" as CLASSIFIER_FAILED.
    for (const [stage, data] of trace.note.mock.calls) {
      if (stage === 'classifier') expect(data).not.toHaveProperty('failed');
    }
  });

  it('เครดิตหมด: โยนต่อ ห้ามกลืนเป็น fallback', async () => {
    const { service } = make();
    const understand = jest
      .fn()
      .mockRejectedValue(new InsufficientCreditException());

    await expect(
      service.retrieve('ราคา', { understand }),
    ).rejects.toBeInstanceOf(InsufficientCreditException);
  });

  it('trace: การเรียกโมเดลอยู่ใต้ classifier แล้วกลับมา retrieval ก่อนค้น', async () => {
    const { service, trace } = make({ semantic: [confident()] });
    const understand = jest.fn().mockResolvedValue(ok(REWRITTEN));

    await service.retrieve('ราคา', { understand });

    const stages = trace.enter.mock.calls.map(([stage]) => stage);
    expect(stages).toEqual(['retrieval', 'classifier', 'retrieval']);
    expect(trace.note).toHaveBeenCalledWith(
      'retrieval',
      expect.objectContaining({
        query: REWRITTEN,
        rewritten: true,
        by: 'pre-search',
      }),
    );
  });
});

describe('KnowledgeRetrievalService — Product RAG ไม่ได้ hook', () => {
  const productResult = {
    route: 'RAG',
    matchType: 'NONE',
    items: [],
    selectedItems: [],
    topScores: [],
    scoreGap: null,
    product: {
      plan: { mode: 'SEARCH' },
      result: { status: 'FOUND', choices: [] },
    },
  } as unknown as KnowledgeRetrievalResult;

  it('product คืนผล: ไม่เรียก hook', async () => {
    const { service } = make({
      products: {
        retrieveProduct: jest.fn().mockResolvedValue(productResult),
      },
    });
    const understand = jest.fn();

    const result = await service.retrieve('ราคา', { understand });

    expect(result).toBe(productResult);
    expect(understand).not.toHaveBeenCalled();
  });

  it('product เรียก legacy แล้วเลือกใช้ legacy (คืน undefined): ใช้ผลที่ค้นด้วยข้อความดิบ ไม่เรียก hook ไม่ค้นซ้ำ', async () => {
    const { service, semanticSearch } = make({
      semantic: [confident()],
      products: {
        retrieveProduct: jest.fn(
          async (
            _message: string,
            _context: unknown,
            _policy: unknown,
            legacy: () => Promise<KnowledgeRetrievalResult>,
          ) => {
            await legacy();
            return undefined;
          },
        ),
      } as unknown as Partial<ProductRetrievalService>,
    });
    const understand = jest.fn();

    const result = await service.retrieve('ราคา', { understand });

    expect(understand).not.toHaveBeenCalled();
    expect(result.searchQuery).toBeUndefined();
    expect(semanticSearch).toHaveBeenCalledTimes(1);
  });

  it('คำถามนโยบายที่ product ขอค้น (callback) ไม่ได้ hook', async () => {
    const understand = jest
      .fn()
      .mockResolvedValue({ status: 'SKIPPED', reason: 'NO_HISTORY' });
    const { service, cacheMatches } = make({
      semantic: [confident()],
      products: {
        retrieveProduct: jest.fn(
          async (
            _message: string,
            _context: unknown,
            policy: (
              query: string,
              embedding: undefined,
              forceGrounded: boolean,
            ) => Promise<KnowledgeRetrievalResult>,
          ) => {
            await policy('นโยบายคืนสินค้า', undefined, true);
            return undefined;
          },
        ),
      } as unknown as Partial<ProductRetrievalService>,
    });

    await service.retrieve('คืนสินค้าได้ไหม', { understand });

    // The policy search ran on its own text; the answering search came after.
    expect(cacheMatches).toHaveBeenCalledWith(
      'นโยบายคืนสินค้า',
      expect.anything(),
      'CACHE',
    );
    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('product ไม่ได้ใช้ legacy และคืน undefined: legacy ที่ตอบได้รับ hook (เรียกครั้งเดียว)', async () => {
    const { service } = make({
      semantic: [confident()],
      products: { retrieveProduct: jest.fn().mockResolvedValue(undefined) },
    });
    const understand = jest.fn().mockResolvedValue(ok(REWRITTEN));

    const result = await service.retrieve('ราคา', { understand });

    expect(understand).toHaveBeenCalledTimes(1);
    expect(result.searchQuery).toBe(REWRITTEN);
  });
});
