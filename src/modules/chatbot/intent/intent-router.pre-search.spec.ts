import { ConfigService } from '@nestjs/config';
import { IntentRouterService } from './intent-router.service';
import { RuleIntentService } from './rule-intent.service';
import type { AiIntentClassifierService } from './ai-intent-classifier.service';
import type { KnowledgeRetrievalService } from '../../knowledge/knowledge-retrieval.service';
import type { RichMenuReplyCacheService } from '../menu/rich-menu-reply-cache.service';
import type {
  ConversationHistoryService,
  ConversationLine,
} from '../context/conversation-history.service';
import { retrievalResult } from '../../knowledge/retrieval-evidence';
import { makeItem } from '../../knowledge/test/knowledge.fixtures';
import type {
  KnowledgeRetrievalResult,
  PreSearchHook,
} from '../../../shared/contracts/chat.types';

const INPUT = 'ขึ้นรถตรงไหนอะ';
const REWRITTEN = 'จุดขึ้นรถจากกรุงเทพไปบุรีรัมย์ตรงไหน';

const lines: ConversationLine[] = [
  { speaker: 'customer', text: 'รถไปบุรีรัมย์มีรอบไหนบ้าง', at: 1 },
  { speaker: 'bot', text: 'รอบเช้า 08.00 ค่ะ', at: 2 },
  { speaker: 'admin', text: 'ขอเช็กให้นะคะ', at: 3 },
];

const understanding = (
  over: Partial<{
    classification: 'BUSINESS' | 'GENERAL';
    standaloneQuery: string;
  }> = {},
) => ({
  status: 'OK' as const,
  understanding: {
    classification: 'BUSINESS' as const,
    confidence: 0.9,
    standaloneQuery: REWRITTEN,
    ambiguousReference: false,
    ...over,
  },
});

const row = makeItem({ id: 'pickup', metadata: { vectorSimilarity: 0.8 } });

function build(
  options: {
    flag?: 'on' | 'off';
    recent?: ConversationLine[];
    retrieved?: KnowledgeRetrievalResult;
    understood?:
      | ReturnType<typeof understanding>
      | { status: 'FAILED'; reason: string };
    withHistory?: boolean;
  } = {},
) {
  const recent = jest.fn().mockResolvedValue(options.recent ?? lines);
  const understand = jest
    .fn<
      Promise<unknown>,
      [
        string,
        {
          userId: string;
          turnId?: string;
          recentMessages: { role: string; text: string }[];
          roomState?: unknown;
        },
      ]
    >()
    .mockResolvedValue(options.understood ?? understanding());
  const classify = jest
    .fn()
    .mockResolvedValue({ classification: 'BUSINESS', confidence: 0.7 });
  const retrieve = jest.fn(
    async (
      text: string,
      context: { understand?: PreSearchHook },
    ): Promise<KnowledgeRetrievalResult> => {
      await context.understand?.(text);
      return (
        options.retrieved ??
        ({
          ...retrievalResult(
            [row],
            [row],
            'LOW_CONFIDENCE',
            'BELOW_MIN_VECTOR_SIMILARITY',
          ),
          searchQuery: REWRITTEN,
        } satisfies KnowledgeRetrievalResult)
      );
    },
  );
  const router = new IntentRouterService(
    new RuleIntentService(),
    { retrieve } as unknown as KnowledgeRetrievalService,
    {
      classifyLowConfidence: classify,
      understandBeforeSearch: understand,
    } as unknown as AiIntentClassifierService,
    {
      byKey: () => null,
      byLabel: () => null,
      labels: () => [],
    } as unknown as RichMenuReplyCacheService,
    undefined,
    new ConfigService({ KNOWLEDGE_QUERY_REWRITE: options.flag ?? 'on' }),
    options.withHistory === false
      ? undefined
      : ({ recent } as unknown as ConversationHistoryService),
  );
  const resolve = (
    extra: Partial<Parameters<IntentRouterService['resolve']>[0]> = {},
  ) =>
    router.resolve({
      userId: 'u1',
      conversationId: 'c1',
      turnId: 'evt-1',
      input: INPUT,
      session: undefined,
      recentMessages: [],
      ...extra,
    });
  return { resolve, recent, understand, classify, retrieve };
}

describe('IntentRouterService — เขียนคำถามใหม่ก่อนค้น', () => {
  it('flag ปิด: ไม่มี hook ไม่อ่านประวัติ และใช้ classifier เดิมเมื่อค้นไม่มั่นใจ', async () => {
    const { resolve, retrieve, recent, understand, classify } = build({
      flag: 'off',
      retrieved: retrievalResult(
        [row],
        [row],
        'LOW_CONFIDENCE',
        'BELOW_MIN_VECTOR_SIMILARITY',
      ),
    });

    const decision = await resolve();

    expect(retrieve.mock.calls[0][1]).not.toHaveProperty('understand');
    expect(recent).not.toHaveBeenCalled();
    expect(understand).not.toHaveBeenCalled();
    expect(classify).toHaveBeenCalledTimes(1);
    expect(decision.action).toBe('ANSWER_KNOWLEDGE');
    expect(decision.contextMessages).toBeUndefined();
  });

  it('อ่านประวัติจาก DB ตามช่วงเวลา, หลังจุดล้าง context, ไม่เกิน 6 บรรทัด และส่งให้โมเดลเป็นข้อความแชท', async () => {
    const { resolve, recent, understand } = build();

    await resolve({
      channel: 'APP',
      meta: { contextResetAt: 777 },
      recentMessages: [
        { role: 'user', text: 'ข้อความใน Redis', source: 'USER', createdAt: 9 },
      ],
    });

    expect(recent).toHaveBeenCalledWith({
      channel: 'APP',
      conversationId: 'c1',
      turnId: 'evt-1',
      windowMs: 1_800_000,
      since: 777,
      maxLines: 6,
    });
    const [, context] = understand.mock.calls[0];
    expect(
      context.recentMessages.map((m: { role: string; text: string }) => [
        m.role,
        m.text,
      ]),
    ).toEqual([
      ['user', 'รถไปบุรีรัมย์มีรอบไหนบ้าง'],
      ['assistant', 'รอบเช้า 08.00 ค่ะ'],
      ['assistant', 'แอดมิน: ขอเช็กให้นะคะ'],
    ]);
    expect(context).toMatchObject({ userId: 'u1', turnId: 'evt-1' });
    expect(context).not.toHaveProperty('roomState');
  });

  it('ห้องที่รอแอดมินส่งแค่ waitingForStaff ไม่ส่งค่าที่คำนวณจากนาฬิกา', async () => {
    const { resolve, understand } = build();

    await resolve({
      handoffPending: true,
      meta: { handoffNoticeAt: Date.now() - 600_000, lastAct: 'FALLBACK' },
    });

    expect(understand.mock.calls[0][1].roomState).toEqual({
      waitingForStaff: true,
    });
  });

  it('hook ถูกเรียกกี่ครั้งก็ใช้โมเดลครั้งเดียว', async () => {
    const { resolve, understand, retrieve } = build();
    retrieve.mockImplementationOnce(async (text, context) => {
      await context.understand?.(text);
      await context.understand?.(text);
      return retrievalResult([row], [row], 'RAG');
    });

    await resolve();

    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('ประวัติไม่มีข้อความลูกค้า: ข้าม ไม่เรียกโมเดล', async () => {
    const { resolve, understand, classify } = build({
      recent: [{ speaker: 'bot', text: 'สวัสดีค่ะ', at: 1 }],
      retrieved: retrievalResult(
        [],
        [],
        'LOW_CONFIDENCE',
        'NO_USABLE_EVIDENCE',
      ),
    });

    await resolve();

    expect(understand).not.toHaveBeenCalled();
    // The classifier is still the one that decides, exactly as before.
    expect(classify).toHaveBeenCalledTimes(1);
  });

  it('DB อ่านประวัติไม่ได้ (ว่าง): ไม่ถอยไปใช้ Redis context ที่อาจถูกล้างไปแล้ว', async () => {
    const { resolve, understand } = build({ recent: [] });

    await resolve({
      recentMessages: [
        { role: 'user', text: 'ข้อความใน Redis', source: 'USER', createdAt: 9 },
      ],
    });

    expect(understand).not.toHaveBeenCalled();
  });

  it('พรีวิวหลังบ้านไม่มีห้องใน DB: ใช้ Redis context เป็นประวัติ', async () => {
    const { resolve, recent, understand } = build();

    await resolve({
      preview: true,
      recentMessages: [
        {
          role: 'user',
          text: 'รถไปบุรีรัมย์มีรอบไหนบ้าง',
          source: 'USER',
          createdAt: 1,
        },
        {
          role: 'assistant',
          text: 'รอบเช้า 08.00 ค่ะ',
          source: 'AI',
          createdAt: 2,
        },
      ],
    });

    expect(recent).not.toHaveBeenCalled();
    expect(understand.mock.calls[0][1].recentMessages).toHaveLength(2);
  });

  it('ค้นไม่มั่นใจ + BUSINESS: ไม่เรียก classifier ไม่ค้นซ้ำ ตอบด้วยคำถามที่เขียนใหม่และประวัติชุดเดียวกัน', async () => {
    const { resolve, classify, retrieve } = build();

    const decision = await resolve();

    expect(classify).not.toHaveBeenCalled();
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(decision).toMatchObject({
      action: 'ANSWER_KNOWLEDGE',
      resolvedQuery: REWRITTEN,
    });
    expect(decision.contextMessages?.map((message) => message.text)).toEqual([
      'รถไปบุรีรัมย์มีรอบไหนบ้าง',
      'รอบเช้า 08.00 ค่ะ',
      'แอดมิน: ขอเช็กให้นะคะ',
    ]);
  });

  it('ค้นไม่มั่นใจ + GENERAL: ตอบทั่วไปด้วยประวัติชุดเดียวกัน ไม่เรียก classifier', async () => {
    const { resolve, classify } = build({
      understood: understanding({
        classification: 'GENERAL',
        standaloneQuery: INPUT,
      }),
      retrieved: retrievalResult(
        [],
        [],
        'LOW_CONFIDENCE',
        'NO_USABLE_EVIDENCE',
      ),
    });

    const decision = await resolve();

    expect(classify).not.toHaveBeenCalled();
    expect(decision.action).toBe('GENERAL_QUESTION');
    expect(decision.contextMessages).toHaveLength(3);
  });

  it('ค้นไม่มั่นใจ + BUSINESS แต่ไม่มีหลักฐาน: ส่งต่อแอดมิน', async () => {
    const { resolve } = build({
      retrieved: retrievalResult(
        [],
        [],
        'LOW_CONFIDENCE',
        'NO_USABLE_EVIDENCE',
      ),
    });

    expect(await resolve()).toMatchObject({
      action: 'CONTACT_ADMIN',
      businessFallback: true,
    });
  });

  it('ค้นมั่นใจ (RAG): ตอบจากคำถามที่เขียนใหม่ ด้วยประวัติเดียวกับที่ใช้ค้น', async () => {
    const { resolve, classify } = build({
      retrieved: {
        ...retrievalResult([row], [row], 'RAG'),
        searchQuery: REWRITTEN,
      },
    });

    const decision = await resolve();

    expect(classify).not.toHaveBeenCalled();
    expect(decision).toMatchObject({
      action: 'ANSWER_KNOWLEDGE',
      resolvedQuery: REWRITTEN,
    });
    expect(decision.contextMessages).toHaveLength(3);
  });

  it('โมเดลพัง: ทางเดิมทั้งหมด (classifier เดิมตัดสิน) และไม่แนบประวัติ DB ให้ตัวตอบ', async () => {
    const { resolve, classify } = build({
      understood: { status: 'FAILED', reason: 'TIMEOUT' },
      retrieved: retrievalResult(
        [row],
        [row],
        'LOW_CONFIDENCE',
        'BELOW_MIN_VECTOR_SIMILARITY',
      ),
    });

    const decision = await resolve();

    expect(classify).toHaveBeenCalledTimes(1);
    expect(decision.action).toBe('ANSWER_KNOWLEDGE');
    expect(decision.contextMessages).toBeUndefined();
    expect(decision.resolvedQuery).toBe(INPUT);
  });

  it('ไม่มี ConversationHistoryService (test/harness เดิม): ไม่มีประวัติ ไม่เรียกโมเดล', async () => {
    const { resolve, understand } = build({ withHistory: false });

    await resolve();

    expect(understand).not.toHaveBeenCalled();
  });
});
