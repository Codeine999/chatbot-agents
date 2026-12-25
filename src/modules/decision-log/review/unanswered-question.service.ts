import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AnswerPattern,
  MicroKnowledge,
  Prisma,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { parseChannelUserId } from '../../../shared/channel/channel-kinds';
import { knowledgeScope } from '../../../shared/knowledge/knowledge-scope';
import { AdminKnowledgeMicroService } from '../../admin/knowledge/admin-knowledge-micro.service';
import { AdminKnowledgePatternService } from '../../admin/knowledge/admin-knowledge-pattern.service';
import { CompanyService } from '../../admin/company/company.service';
import type { CreateAdminAnswerPatternDto } from '../../admin/knowledge/dto/admin-answer-pattern.dto';
import type { CreateAdminMicroKnowledgeDto } from '../../admin/knowledge/dto/admin-micro-knowledge.dto';
import type {
  AttachToAnswerPatternDto,
  AttachToMicroKnowledgeDto,
  KnowledgeType,
  ListUnansweredQuestionsQueryDto,
  ReviewStatus,
  UpdateQuestionReviewDto,
} from './unanswered-question.dto';

const MAX_QUESTION_EXAMPLES = 100;
const MAX_QUESTION_LENGTH = 2_000;
/** `reviewStatus` of a deleted question: stored, never listed or reviewable. */
const DELETED = 'DELETED';

const itemSelect = {
  id: true,
  createdAt: true,
  channel: true,
  userId: true,
  conversationId: true,
  inputText: true,
  answerType: true,
  fallbackReason: true,
  reviewStatus: true,
  reviewedAt: true,
  reviewedBy: true,
  knowledgeType: true,
  knowledgeId: true,
} satisfies Prisma.DecisionLogSelect;

type Knowledge = AnswerPattern | MicroKnowledge;

type ItemRow = Prisma.DecisionLogGetPayload<{ select: typeof itemSelect }>;

/**
 * Questions the bot could not answer, for admins to turn into knowledge.
 *
 * A question is a text turn with the customer's words that ended in a
 * fallback: photos, stickers and registration turns (no stored text) never
 * count. Reviewing one only sets the review columns; `isFallback` and
 * `fallbackReason` keep recording what the bot did, so fallback statistics
 * stay true.
 */
@Injectable()
export class UnansweredQuestionService {
  private readonly microTenantId: string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly companies: CompanyService,
    private readonly patterns: AdminKnowledgePatternService,
    private readonly micro: AdminKnowledgeMicroService,
    config: ConfigService,
  ) {
    this.microTenantId = knowledgeScope(config).tenantId;
  }

  async list(query: ListUnansweredQuestionsQueryDto) {
    const companyId = await this.companies.getCompanyId();
    const where: Prisma.DecisionLogWhereInput = {
      ...unanswered(companyId),
      ...(query.q
        ? { inputText: { contains: query.q, mode: 'insensitive' } }
        : {}),
      ...(query.status === 'ALL'
        ? {}
        : { reviewStatus: query.status === 'OPEN' ? null : query.status }),
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.fallbackReason ? { fallbackReason: query.fallbackReason } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };
    if (query.cursor) {
      const cursor = await this.prisma.decisionLog.findFirst({
        where: { id: query.cursor, companyId },
        select: { createdAt: true, id: true },
      });
      if (!cursor) throw new NotFoundException('Cursor not found');
      where.OR = [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ];
    }

    const rows = await this.prisma.decisionLog.findMany({
      where,
      select: itemSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const customers = await this.customers(companyId, page);
    return {
      items: page.map((row) => ({
        ...toItem(row),
        customer: {
          // The channel user id, for when the asker has no display name.
          id: row.userId,
          ...(customers.get(row.userId) ?? { name: null, pictureUrl: null }),
        },
      })),
      nextCursor: rows.length > query.limit ? page[page.length - 1].id : null,
    };
  }

  /**
   * New knowledge from a question, with the body of the admin create
   * endpoint. The customer's text goes first in `questionExamples`.
   */
  createAnswerPattern(
    id: string,
    body: CreateAdminAnswerPatternDto,
    adminId?: string,
  ) {
    return this.create(id, 'ANSWER_PATTERN', body, adminId, (input) =>
      this.patterns.create(input, adminId),
    );
  }

  createMicroKnowledge(
    id: string,
    body: CreateAdminMicroKnowledgeDto,
    adminId?: string,
  ) {
    return this.create(id, 'MICRO_KNOWLEDGE', body, adminId, (input) =>
      this.micro.create(input, adminId),
    );
  }

  /**
   * Adds the question to an existing row, with the body of the admin PATCH
   * (empty is fine). `questionExamples` in the body replaces the list, as it
   * does there; without it the current list is kept.
   */
  attachToAnswerPattern(
    id: string,
    knowledgeId: string,
    body: AttachToAnswerPatternDto,
    adminId?: string,
  ) {
    return this.attach(
      id,
      'ANSWER_PATTERN',
      { knowledgeId, body, adminId },
      (input) => this.patterns.update(knowledgeId, input, adminId),
    );
  }

  attachToMicroKnowledge(
    id: string,
    knowledgeId: string,
    body: AttachToMicroKnowledgeDto,
    adminId?: string,
  ) {
    return this.attach(
      id,
      'MICRO_KNOWLEDGE',
      { knowledgeId, body, adminId },
      (input) => this.micro.update(knowledgeId, input, adminId),
    );
  }

  /** Dismiss a question with nothing to add, or reopen a reviewed one. */
  async updateReview(
    id: string,
    { status }: UpdateQuestionReviewDto,
    adminId?: string,
  ) {
    const companyId = await this.companies.getCompanyId();
    const where = { id, ...unanswered(companyId) };
    const updated = await this.prisma.decisionLog.updateMany({
      // Dismissing a resolved question would hide which knowledge answers it.
      where: status === 'DISMISSED' ? { ...where, reviewStatus: null } : where,
      data:
        status === 'OPEN'
          ? {
              reviewStatus: null,
              reviewedAt: null,
              reviewedBy: null,
              knowledgeType: null,
              knowledgeId: null,
            }
          : {
              reviewStatus: 'DISMISSED',
              reviewedAt: new Date(),
              reviewedBy: adminId ?? null,
            },
    });
    if (!updated.count) await this.explainMissing(id, companyId);
    return this.review(id);
  }

  /**
   * Takes a question out of the unanswered list for good, in any status. Only
   * a mark: the decision log row (usage and fallback statistics) and any
   * knowledge made from it stay.
   */
  async remove(id: string, adminId?: string): Promise<void> {
    const companyId = await this.companies.getCompanyId();
    const { count } = await this.prisma.decisionLog.updateMany({
      where: { id, ...unanswered(companyId) },
      data: {
        reviewStatus: DELETED,
        reviewedAt: new Date(),
        reviewedBy: adminId ?? null,
      },
    });
    if (!count) throw new NotFoundException('Question not found');
  }

  private async create<T extends { questionExamples: string[] }>(
    id: string,
    type: KnowledgeType,
    body: T,
    adminId: string | undefined,
    write: (input: T) => Promise<Knowledge>,
  ) {
    const { question, joined } = await this.claim(id, type, adminId);
    const added = !joined && isUsableExample(question);
    const knowledge = await this.released(id, () =>
      write({
        ...body,
        questionExamples: joined
          ? uniqueExamples(body.questionExamples)
          : withQuestion(question, body.questionExamples),
      }),
    );
    return this.resolved(id, knowledge, added);
  }

  private async attach<T extends { questionExamples?: string[] }>(
    id: string,
    type: KnowledgeType,
    {
      knowledgeId,
      body,
      adminId,
    }: { knowledgeId: string; body: T; adminId?: string },
    write: (input: T & { questionExamples: string[] }) => Promise<Knowledge>,
  ) {
    const { question, joined } = await this.claim(id, type, adminId);
    const added = !joined && isUsableExample(question);
    const knowledge = await this.released(id, async () => {
      const examples =
        body.questionExamples ??
        (await this.currentExamples(type, knowledgeId));
      return write({
        ...body,
        questionExamples: joined
          ? uniqueExamples(examples)
          : withQuestion(question, examples),
      });
    });
    return this.resolved(id, knowledge, added);
  }

  /**
   * Marks the question RESOLVED before any knowledge is written, so a double
   * submit or two admins cannot create the same knowledge twice. A failed
   * write reopens it (`released`).
   */
  private async claim(
    id: string,
    type: KnowledgeType,
    adminId?: string,
  ): Promise<{ question: string; joined: boolean }> {
    const companyId = await this.companies.getCompanyId();
    const row = await this.prisma.decisionLog.findFirst({
      where: { id, ...unanswered(companyId) },
      select: { inputText: true, trace: true },
    });
    if (!row?.inputText) throw new NotFoundException('Question not found');

    const claimed = await this.prisma.decisionLog.updateMany({
      where: { id, companyId, reviewStatus: null },
      data: {
        reviewStatus: 'RESOLVED',
        reviewedAt: new Date(),
        reviewedBy: adminId ?? null,
        knowledgeType: type,
        knowledgeId: null,
      },
    });
    if (!claimed.count)
      throw new ConflictException(
        'This question was already reviewed; reopen it first',
      );
    return { question: row.inputText, joined: isJoinedTurn(row.trace) };
  }

  /** Runs the knowledge write; any failure reopens the question and rethrows. */
  private async released<T>(id: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      await this.prisma.decisionLog.updateMany({
        where: { id, reviewStatus: 'RESOLVED', knowledgeId: null },
        data: {
          reviewStatus: null,
          reviewedAt: null,
          reviewedBy: null,
          knowledgeType: null,
        },
      });
      throw error;
    }
  }

  private async resolved(id: string, knowledge: Knowledge, added: boolean) {
    await this.prisma.decisionLog.update({
      where: { id },
      data: { knowledgeId: knowledge.id },
    });
    return { knowledge, questionAdded: added, review: await this.review(id) };
  }

  private async review(id: string) {
    const row = await this.prisma.decisionLog.findUniqueOrThrow({
      where: { id },
      select: itemSelect,
    });
    return toItem(row).review;
  }

  private async currentExamples(
    type: KnowledgeType,
    knowledgeId: string,
  ): Promise<string[]> {
    const row =
      type === 'ANSWER_PATTERN'
        ? await this.prisma.answerPattern.findUnique({
            where: { id: knowledgeId },
            select: { questionExamples: true },
          })
        : await this.prisma.microKnowledge.findFirst({
            where: { id: knowledgeId, tenantId: this.microTenantId },
            select: { questionExamples: true },
          });
    if (!row)
      throw new NotFoundException(
        type === 'ANSWER_PATTERN'
          ? 'Answer pattern not found'
          : 'Micro knowledge not found',
      );
    return row.questionExamples;
  }

  private async explainMissing(id: string, companyId: string): Promise<never> {
    const exists = await this.prisma.decisionLog.count({
      where: { id, ...unanswered(companyId) },
    });
    if (!exists) throw new NotFoundException('Question not found');
    throw new ConflictException(
      'A resolved question cannot be dismissed; reopen it first',
    );
  }

  /** Display name (and LINE picture) of each asker, read in two queries. */
  private async customers(companyId: string, rows: ItemRow[]) {
    const lineUserIds = new Set<string>();
    const contactIds = new Map<string, string>();
    for (const { channel, userId } of rows) {
      if (channel === 'LINE') lineUserIds.add(userId);
      else {
        const contact = parseChannelUserId(userId);
        if (contact) contactIds.set(contact.contactId, userId);
      }
    }

    const [members, contacts] = await Promise.all([
      lineUserIds.size
        ? this.prisma.lineMember.findMany({
            where: { lineUserId: { in: [...lineUserIds] } },
            select: { lineUserId: true, displayName: true, pictureUrl: true },
          })
        : [],
      contactIds.size
        ? this.prisma.channelContact.findMany({
            where: { companyId, id: { in: [...contactIds.keys()] } },
            select: { id: true, displayName: true },
          })
        : [],
    ]);

    const byUserId = new Map<
      string,
      { name: string | null; pictureUrl: string | null }
    >();
    for (const member of members)
      byUserId.set(member.lineUserId, {
        name: member.displayName,
        pictureUrl: member.pictureUrl,
      });
    for (const contact of contacts)
      byUserId.set(contactIds.get(contact.id)!, {
        name: contact.displayName,
        pictureUrl: null,
      });
    return byUserId;
  }
}

/**
 * The turn answered several messages at once. Their joined text is not a
 * phrasing anyone types, so it must not become a `questionExamples` entry.
 */
function isJoinedTurn(trace: Prisma.JsonValue | undefined): boolean {
  return (
    Array.isArray(trace) &&
    trace.some((note) => {
      const { stage, data } = (note ?? {}) as {
        stage?: unknown;
        data?: { messages?: unknown };
      };
      return stage === 'inbound' && typeof data?.messages === 'number';
    })
  );
}

/** Customer text turns that ended in a fallback. */
function unanswered(companyId: string) {
  return {
    companyId,
    isFallback: true,
    messageType: 'text',
    inputText: { not: null },
    // `not` alone would also drop the open (null) rows.
    AND: [{ OR: [{ reviewStatus: null }, { reviewStatus: { not: DELETED } }] }],
  } satisfies Prisma.DecisionLogWhereInput;
}

function toItem(row: ItemRow) {
  return {
    id: row.id,
    askedAt: row.createdAt,
    channel: row.channel,
    conversationId: row.conversationId,
    question: row.inputText,
    answerType: row.answerType,
    fallbackReason: row.fallbackReason,
    review: {
      status: (row.reviewStatus ?? 'OPEN') as ReviewStatus,
      reviewedAt: row.reviewedAt,
      reviewedBy: row.reviewedBy,
      knowledgeType: row.knowledgeType as KnowledgeType | null,
      knowledgeId: row.knowledgeId,
    },
  };
}

/**
 * The logged text is PII-redacted and clipped with "…", so such a text is not
 * what customers type: it is left out, and the admin adds a clean phrasing.
 */
export function isUsableExample(question: string): boolean {
  return !/\[REDACTED_[A-Z]+\]/.test(question) && !question.endsWith('…');
}

/** The customer's text first (when usable), then the rest, without repeats. */
export function withQuestion(
  question: string,
  examples: readonly string[],
): string[] {
  return uniqueExamples(
    isUsableExample(question) ? [question, ...examples] : examples,
  );
}

/** Trimmed, without repeats, within the column's limits. */
export function uniqueExamples(examples: readonly string[]): string[] {
  const unique = [
    ...new Set(
      examples
        .map((text) => text.trim().slice(0, MAX_QUESTION_LENGTH))
        .filter(Boolean),
    ),
  ];
  if (unique.length > MAX_QUESTION_EXAMPLES)
    throw new BadRequestException(
      `questionExamples would exceed ${MAX_QUESTION_EXAMPLES} items`,
    );
  return unique;
}
