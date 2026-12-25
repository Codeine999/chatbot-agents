/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
// Hand-made fakes: untyped and async to match what they stand in for.
import { Prisma } from '../../src/generated/prisma/client';

/**
 * The few Prisma calls burst grouping and the channel flows make, in memory.
 * Interactive transactions run one at a time, which stands in for the room's
 * advisory lock. No database is involved.
 */
type Row = Record<string, any>;

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : a === b;

function matches(value: any, condition: any): boolean {
  if (condition === null) return value === null || value === undefined;
  if (typeof condition !== 'object' || condition instanceof Date)
    return same(value, condition);
  if (Array.isArray(condition.path))
    return (
      condition.path.reduce((v: any, k: string) => v?.[k], value) ===
      condition.equals
    );
  return Object.entries(condition).every(
    ([operator, operand]: [string, any]) => {
      if (operator === 'in')
        return operand.some((o: unknown) => same(value, o));
      if (operator === 'not') return !matches(value, operand);
      if (value === null || value === undefined) return false;
      if (operator === 'lt') return value < operand;
      if (operator === 'lte') return value <= operand;
      if (operator === 'gt') return value > operand;
      if (operator === 'gte') return value >= operand;
      throw new Error(`unsupported operator ${operator}`);
    },
  );
}

function where(row: Row, filter: Row = {}): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (key === 'OR') return condition.some((f: Row) => where(row, f));
    if (key === 'AND') return condition.every((f: Row) => where(row, f));
    // A compound unique: { conversationId_externalMessageId: {...} }.
    if (key.includes('_')) return where(row, condition);
    return matches(row[key], condition);
  });
}

function apply(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    row[key] =
      value && typeof value === 'object' && 'increment' in value
        ? (row[key] ?? 0) + (value as { increment: number }).increment
        : value;
  }
}

const sort = (rows: Row[], orderBy: any) => {
  const keys = [orderBy ?? []].flat().map((o: Row) => Object.entries(o)[0]);
  return rows.sort((a, b) => {
    for (const [key, direction] of keys) {
      if (same(a[key], b[key])) continue;
      const order = a[key] < b[key] ? -1 : 1;
      return direction === 'desc' ? -order : order;
    }
    return 0;
  });
};

export class MemoryTable {
  rows: Row[] = [];
  calls = 0;
  private sequence = 0;

  constructor(
    private readonly unique: readonly string[],
    private readonly defaults: () => Row = () => ({}),
    private readonly relations: (row: Row) => Row = () => ({}),
  ) {}

  private read(row: Row | undefined) {
    return row ? { ...row, ...this.relations(row) } : null;
  }

  private insert(data: Row): Row {
    const row: Row = {
      id: `id-${++this.sequence}`,
      createdAt: new Date(),
      ...this.defaults(),
    };
    apply(row, data);
    const taken = this.unique.some(
      (key) =>
        row[key] !== undefined &&
        row[key] !== null &&
        this.rows.some((other) => same(other[key], row[key])),
    );
    if (taken)
      throw new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: [...this.unique] },
      });
    this.rows.push(row);
    return row;
  }

  findUnique = async (args: any) => {
    this.calls++;
    return this.read(this.rows.find((row) => where(row, args.where)));
  };

  findUniqueOrThrow = async (args: any) => {
    const row = await this.findUnique(args);
    if (!row) throw new Error('not found');
    return row;
  };

  findFirst = async (args: any = {}) => {
    const [row] = await this.findMany(args);
    return row ?? null;
  };

  findMany = async (args: any = {}) => {
    this.calls++;
    const found = sort(
      this.rows.filter((row) => where(row, args.where)),
      args.orderBy,
    );
    return found.slice(0, args.take ?? found.length).map((r) => this.read(r)!);
  };

  create = async (args: any) => {
    this.calls++;
    return this.read(this.insert(args.data))!;
  };

  createMany = async (args: any) => {
    this.calls++;
    let count = 0;
    for (const data of [args.data].flat()) {
      try {
        this.insert(data);
        count++;
      } catch (error) {
        if (!args.skipDuplicates) throw error;
      }
    }
    return { count };
  };

  updateMany = async (args: any) => {
    this.calls++;
    const found = this.rows.filter((row) => where(row, args.where));
    found.forEach((row) => apply(row, args.data));
    return { count: found.length };
  };

  update = async (args: any) => {
    this.calls++;
    const row = this.rows.find((r) => where(r, args.where));
    if (!row) throw new Error('not found');
    apply(row, args.data);
    return this.read(row)!;
  };

  upsert = async (args: any) => {
    this.calls++;
    const row = this.rows.find((r) => where(r, args.where));
    if (!row) return this.read(this.insert({ ...args.create }))!;
    apply(row, args.update);
    return this.read(row)!;
  };

  deleteMany = async (args: any) => {
    this.calls++;
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !where(row, args.where));
    return { count: before - this.rows.length };
  };
}

export function memoryPrisma() {
  const lineConversation = new MemoryTable(['lineMemberId'], () => ({
    status: 'open',
  }));
  const channelConversation = new MemoryTable(['contactId'], () => ({
    status: 'open',
    channel: 'FACEBOOK',
    activeTurnId: null,
    activeUntil: null,
    unreadCount: 0,
  }));
  const tables = {
    chatTurnMessage: new MemoryTable(['key'], () => ({
      sourceId: null,
      leaderKey: null,
      frozenAt: null,
      activeUntil: null,
      runner: null,
    })),
    processedLineWebhookEvent: new MemoryTable(['webhookEventId'], () => ({
      status: 'COMPLETED',
      attempts: 0,
      leaseOwner: null,
      leaseUntil: null,
      processedAt: new Date(),
    })),
    lineConversation,
    lineChatHistory: new MemoryTable(
      ['lineMessageId', 'deliveryId'],
      () => ({ source: 'LIVE', deliveryId: null, lineMessageId: null }),
      (row) => ({
        conversation: lineConversation.rows.find(
          (c) => c.id === row.conversationId,
        ) ?? { status: 'open' },
      }),
    ),
    lineMember: new MemoryTable(['lineUserId']),
    lineDelivery: new MemoryTable(['key']),
    channelConversation,
    channelMessage: new MemoryTable(
      ['id', 'replyToId'],
      () => ({ replyToId: null }),
      (row) => ({
        conversation: channelConversation.rows.find(
          (c) => c.id === row.conversationId,
        ),
      }),
    ),
    channelContact: new MemoryTable(['id']),
  };

  let queue: Promise<unknown> = Promise.resolve();
  const prisma = {
    ...tables,
    $executeRaw: async () => 0,
    $transaction: (work: any): Promise<any> => {
      if (Array.isArray(work)) return Promise.all(work);
      const run = queue.then(() => work(prisma));
      queue = run.catch(() => undefined);
      return run;
    },
  };
  return prisma;
}
