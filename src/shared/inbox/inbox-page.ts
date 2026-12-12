import { BadRequestException } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ROOM_STATUS, ROOM_STATUSES } from './room-status';

export const blankToUndefined = (value: unknown) =>
  value === null || value === '' ? undefined : value;

export const INBOX_DEFAULT_PAGE_SIZE = 30;

/**
 * Room-list query shared by the LINE and App inboxes. Sending any of these
 * switches the endpoint to the paged `{ items, nextCursor }` response; with
 * none, it keeps returning the legacy array until the dashboard migrates.
 */
export const inboxConversationsQueryObject = z.object({
  limit: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(100).optional(),
  ),
  cursor: z.preprocess(blankToUndefined, z.string().max(300).optional()),
  status: z.preprocess(blankToUndefined, z.enum(ROOM_STATUSES).optional()),
  unread: z.preprocess(
    (value) =>
      value === 'true'
        ? true
        : value === 'false'
          ? false
          : blankToUndefined(value),
    z.boolean().optional(),
  ),
  q: z.preprocess(
    blankToUndefined,
    z.string().trim().min(1).max(100).optional(),
  ),
  /** Order inside each group (waiting rooms first, except the merged inbox). */
  order: z.preprocess(
    blankToUndefined,
    z.enum(['newest', 'oldest']).optional(),
  ),
});

export const listInboxConversationsQuerySchema = z.preprocess(
  (value) => value ?? {},
  inboxConversationsQueryObject,
);

export class ListInboxConversationsQueryDto extends createZodDto(
  listInboxConversationsQuerySchema,
) {}

export type ListInboxConversationsQuery = z.infer<
  typeof listInboxConversationsQuerySchema
>;

export const isPagedInboxQuery = (query: ListInboxConversationsQuery) =>
  Object.values(query).some((value) => value !== undefined);

/** What narrows a room list, apart from the page position. */
export type InboxRoomFilter = Pick<
  ListInboxConversationsQuery,
  'status' | 'unread' | 'q' | 'order'
>;

export type InboxRoomOrder = NonNullable<ListInboxConversationsQuery['order']>;

/** Room totals for one channel (or the sum of several). */
export type InboxRoomCounts = {
  all: number;
  unread: number;
  status: { waitingAdmin: number; open: number; done: number };
};

export const emptyInboxRoomCounts = (): InboxRoomCounts => ({
  all: 0,
  unread: 0,
  status: { waitingAdmin: 0, open: 0, done: 0 },
});

export const addInboxRoomCounts = (
  a: InboxRoomCounts,
  b: InboxRoomCounts,
): InboxRoomCounts => ({
  all: a.all + b.all,
  unread: a.unread + b.unread,
  status: {
    waitingAdmin: a.status.waitingAdmin + b.status.waitingAdmin,
    open: a.status.open + b.status.open,
    done: a.status.done + b.status.done,
  },
});

/** Builds the counts from a `groupBy status` result plus the unread total. */
export function toInboxRoomCounts(
  byStatus: { status: string; _count: { _all: number } }[],
  unread: number,
): InboxRoomCounts {
  const counts = emptyInboxRoomCounts();
  counts.unread = unread;
  for (const row of byStatus) {
    const n = row._count._all;
    counts.all += n;
    if (row.status === ROOM_STATUS.WAITING_ADMIN)
      counts.status.waitingAdmin += n;
    else if (row.status === ROOM_STATUS.OPEN) counts.status.open += n;
    else if (row.status === ROOM_STATUS.DONE) counts.status.done += n;
  }
  return counts;
}

/**
 * Status condition for one group: the waiting group, or the rest narrowed to
 * the asked status (`open` / `done`) when there is one.
 */
export const roomStatusWhere = (
  waiting: boolean | undefined,
  status?: ListInboxConversationsQuery['status'],
) => {
  // `undefined` = one flat list (no waiting group): only the asked status.
  if (waiting === undefined) return status ? { status } : {};
  return {
    status: waiting
      ? ROOM_STATUS.WAITING_ADMIN
      : status && status !== ROOM_STATUS.WAITING_ADMIN
        ? status
        : { not: ROOM_STATUS.WAITING_ADMIN },
  };
};

/** Position after the last room returned; `after` absent = start of the group. */
type InboxCursor = Readonly<{
  /** Absent in a flat (not grouped by waiting) list. */
  waiting?: boolean;
  after?: Readonly<{ lastMessageAt: Date; id: string }>;
}>;

const cursorSchema = z.object({
  w: z.boolean().optional(),
  t: z.string().datetime().optional(),
  id: z.string().uuid().optional(),
});

export function encodeInboxCursor(cursor: InboxCursor): string {
  return Buffer.from(
    JSON.stringify({
      w: cursor.waiting,
      t: cursor.after?.lastMessageAt.toISOString(),
      id: cursor.after?.id,
    }),
  ).toString('base64url');
}

export function decodeInboxCursor(raw: string): InboxCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString());
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
  const result = cursorSchema.safeParse(parsed);
  if (
    !result.success ||
    (result.data.t === undefined) !== (result.data.id === undefined)
  ) {
    throw new BadRequestException('Invalid cursor');
  }
  const { w, t, id } = result.data;
  return {
    waiting: w,
    after: t && id ? { lastMessageAt: new Date(t), id } : undefined,
  };
}

/** Keyset condition for rooms in `inboxRoomOrder(order)`. */
export function afterRoom(
  after?: InboxCursor['after'],
  order: InboxRoomOrder = 'newest',
) {
  if (!after) return {};
  if (order === 'oldest') {
    return {
      OR: [
        { lastMessageAt: { gt: after.lastMessageAt } },
        { lastMessageAt: after.lastMessageAt, id: { gt: after.id } },
      ],
    };
  }
  return {
    OR: [
      { lastMessageAt: { lt: after.lastMessageAt } },
      { lastMessageAt: after.lastMessageAt, id: { lt: after.id } },
    ],
  };
}

export const INBOX_ROOM_ORDER = [
  { lastMessageAt: 'desc' as const },
  { id: 'desc' as const },
];

export const inboxRoomOrder = (order: InboxRoomOrder = 'newest') => {
  const direction = order === 'newest' ? ('desc' as const) : ('asc' as const);
  return [{ lastMessageAt: direction }, { id: direction }];
};

/**
 * Same order as `inboxRoomOrder` for rows merged from several tables. Ids
 * are lowercase uuids, so string order matches Postgres uuid order.
 */
export function compareInboxRooms(order: InboxRoomOrder = 'newest') {
  const sign = order === 'newest' ? -1 : 1;
  return (
    a: { lastMessageAt: Date; id: string },
    b: { lastMessageAt: Date; id: string },
  ) =>
    sign * (a.lastMessageAt.getTime() - b.lastMessageAt.getTime()) ||
    sign * (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Pages rooms in inbox order: every room waiting for an admin first, then the
 * rest, each group in `order`. With `waitingFirst: false` there is one flat
 * list ordered only by `lastMessageAt` (`fetch` gets `waiting` undefined).
 * `fetch` loads one group past the keyset; it is asked for one extra row to
 * learn whether more remain.
 */
export async function pageInboxRooms<
  T extends { id: string; lastMessageAt: Date },
>(
  query: Pick<ListInboxConversationsQuery, 'limit' | 'cursor' | 'status'>,
  fetch: (
    waiting: boolean | undefined,
    after: InboxCursor['after'],
    take: number,
  ) => Promise<T[]>,
  options: { waitingFirst?: boolean } = {},
): Promise<{ items: T[]; nextCursor: string | null }> {
  const limit = query.limit ?? INBOX_DEFAULT_PAGE_SIZE;
  const cursor = query.cursor ? decodeInboxCursor(query.cursor) : undefined;
  const groups: (boolean | undefined)[] =
    options.waitingFirst === false
      ? [undefined]
      : [true, false].filter(
          (waiting) =>
            (query.status === undefined ||
              waiting === (query.status === 'waiting_admin')) &&
            // A cursor in the second group never goes back to the first.
            (!cursor || cursor.waiting || !waiting),
        );

  const items: T[] = [];
  for (const waiting of groups) {
    const after =
      cursor && cursor.waiting === waiting ? cursor.after : undefined;
    const need = limit - items.length;
    const rows = await fetch(waiting, after, need + 1);
    if (rows.length > need) {
      const page = rows.slice(0, need);
      items.push(...page);
      const last = page.at(-1);
      return {
        items,
        nextCursor: encodeInboxCursor({
          waiting,
          after: last
            ? { lastMessageAt: last.lastMessageAt, id: last.id }
            : after,
        }),
      };
    }
    items.push(...rows);
  }
  return { items, nextCursor: null };
}

/**
 * Message-history keyset. `beforeId`/`afterId` break ties between messages
 * stored in the same millisecond; without them the old date-only cursor holds.
 */
export function messageKeyset(
  before: Date | undefined,
  beforeId: string | undefined,
  after: Date | undefined,
  afterId: string | undefined,
) {
  if (beforeId && !before) {
    throw new BadRequestException('beforeId requires before');
  }
  if (afterId && !after) {
    throw new BadRequestException('afterId requires after');
  }
  if (after) {
    return afterId
      ? {
          OR: [
            { createdAt: { gt: after } },
            { createdAt: after, id: { gt: afterId } },
          ],
        }
      : { createdAt: { gt: after } };
  }
  if (before) {
    return beforeId
      ? {
          OR: [
            { createdAt: { lt: before } },
            { createdAt: before, id: { lt: beforeId } },
          ],
        }
      : { createdAt: { lt: before } };
  }
  return {};
}
