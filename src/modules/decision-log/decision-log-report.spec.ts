import { ADMIN_ROLES_KEY } from '../../shared/guards/admin-roles.guard';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CompanyService } from '../admin/company/company.service';
import { DecisionLogQueryService } from './decision-log-query.service';
import { DecisionLogReportController } from './decision-log-report.controller';
import { DecisionLogReportQueryDto } from './dto/decision-log-query.dto';

const group = (answerType: string, isFallback: boolean, count: number) => ({
  answerType,
  isFallback,
  _count: { _all: count },
});

const row = (id: string) => ({
  id,
  createdAt: new Date('2026-12-02T00:00:00Z'),
  channel: 'FACEBOOK',
  messageType: 'text',
  status: 'COMPLETED',
  inputText: 'ส่งฟรีไหม',
  responseText: 'ส่งฟรีเมื่อซื้อครบ 500 บาท',
  action: 'ANSWER_KNOWLEDGE',
  intent: 'KNOWLEDGE',
  routeSource: 'RETRIEVAL',
  routeConfidence: 0.82,
  routeReason: 'rag',
  retrievalQuery: 'ส่งฟรีไหม',
  retrievalRoute: 'RAG',
  matchType: 'HYBRID',
  retrievalFallbackReason: null,
  topVectorSimilarity: 0.81,
  topLexicalScore: 2.4,
  candidateCount: 3,
  answerType: 'KNOWLEDGE',
  answerMode: 'GROUNDED',
  isFallback: false,
  fallbackReason: null,
  handoffRequested: false,
  responseSource: 'KNOWLEDGE',
  latencyMs: 1200,
});

function build() {
  const prisma = {
    decisionLog: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([row('b'), row('a')]),
      groupBy: jest
        .fn()
        .mockResolvedValue([
          group('GENERAL', false, 5),
          group('KNOWLEDGE', false, 3),
          group('MICRO_KNOWLEDGE', false, 2),
          group('MIXED_KNOWLEDGE', false, 1),
          group('MIXED_KNOWLEDGE', true, 4),
          group('PRODUCT', false, 6),
          group('PRODUCT', true, 2),
          group('RULE', false, 7),
          group('HANDOFF', false, 1),
        ]),
    },
  };
  const service = new DecisionLogQueryService(
    prisma as unknown as PrismaService,
    { getCompanyId: () => Promise.resolve('company-a') } as CompanyService,
  );
  return { service, prisma };
}

const parse = (query: Record<string, string>) =>
  DecisionLogReportQueryDto.schema.parse(query);

describe('decision log report', () => {
  it('is for the dev role only', () => {
    expect(
      Reflect.getMetadata(ADMIN_ROLES_KEY, DecisionLogReportController),
    ).toEqual(['dev']);
  });

  it('counts answered turns per type and fallbacks separately', async () => {
    const { service } = build();
    const result = await service.report(parse({}));
    expect(result.counts).toEqual({
      total: 31,
      fallback: 6,
      general: 5,
      knowledge: 3,
      microKnowledge: 2,
      mixedKnowledge: 1,
      other: 14,
    });
  });

  it('has parts that always add up to the total', async () => {
    const { service } = build();
    const { total, ...parts } = (await service.report(parse({}))).counts;
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(total);
  });

  it('filters rows by fallback but counts by channel only', async () => {
    const { service, prisma } = build();
    await service.report(
      parse({ channel: 'FACEBOOK', isFallback: 'true', limit: '1' }),
    );
    const scope = { companyId: 'company-a', channel: 'FACEBOOK' };
    expect(prisma.decisionLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ...scope, isFallback: true },
        take: 2,
      }),
    );
    expect(prisma.decisionLog.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: scope }),
    );
  });

  it('returns question, final answer and how the turn was decided', async () => {
    const { service } = build();
    const result = await service.report(parse({ limit: '1' }));
    expect(result.nextCursor).toBe('b');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      question: 'ส่งฟรีไหม',
      answer: 'ส่งฟรีเมื่อซื้อครบ 500 บาท',
      route: { action: 'ANSWER_KNOWLEDGE', confidence: 0.82 },
      retrieval: { route: 'RAG', topVectorSimilarity: 0.81 },
      answerMode: 'GROUNDED',
      fallbackReason: null,
      latencyMs: 1200,
    });
  });

  it('rejects an unknown channel', () => {
    expect(() => parse({ channel: 'EMAIL' })).toThrow();
  });
});
