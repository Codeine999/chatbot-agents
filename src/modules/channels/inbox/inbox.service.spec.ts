import {
  afterRoom,
  compareInboxRooms,
  roomStatusWhere,
  toInboxRoomCounts,
  type InboxRoomOrder,
} from '../../../shared/inbox/inbox-page';
import { updateRoomStatusSchema } from '../../../shared/inbox/room-status';
import { InboxService } from './inbox.service';
import {
  listAllInboxConversationsQuerySchema,
  type ListAllInboxConversationsQuery,
} from './inbox.dto';

type Row = {
  id: string;
  lastMessageAt: Date;
  status: string;
  unreadCount: number;
};

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute));

/** One table: filters, keyset and order the way the Prisma queries do. */
function table(rows: Row[]) {
  return (
    filter: { status?: string; unread?: boolean; order?: InboxRoomOrder },
    waiting: boolean,
    after: { lastMessageAt: Date; id: string } | undefined,
    take: number,
  ) => {
    const sort = compareInboxRooms(filter.order);
    const past = (row: Row) => !after || sort(after, row) < 0; // strictly after the cursor in this order
    return Promise.resolve(
      rows
        .filter((row) => (row.status === 'waiting_admin') === waiting)
        .filter(
          (row) => waiting || !filter.status || row.status === filter.status,
        )
        .filter((row) => !filter.unread || row.unreadCount > 0)
        .filter(past)
        .sort(sort)
        .slice(0, take),
    );
  };
}

function service(lineRows: Row[], facebookRows: Row[]) {
  const line = table(lineRows);
  const facebook = table(facebookRows);
  const lineService = {
    findInboxRooms: jest.fn(line),
    toInboxItems: jest.fn((rows: Row[]) => Promise.resolve(rows)),
  };
  const channelService = {
    findInboxRooms: jest.fn(
      (
        _company: string,
        _channel: string,
        filter: { status?: string; unread?: boolean; order?: InboxRoomOrder },
        waiting: boolean,
        after: { lastMessageAt: Date; id: string } | undefined,
        take: number,
      ) => facebook(filter, waiting, after, take),
    ),
    toInboxItems: jest.fn((_channel: string, rows: Row[]) =>
      Promise.resolve(rows),
    ),
  };
  const scopes = {
    forAdmin: jest.fn(() => Promise.resolve({ companyId: 'company-1' })),
  };
  return {
    inbox: new InboxService(
      lineService as never,
      channelService as never,
      scopes as never,
    ),
    lineService,
    channelService,
    scopes,
  };
}

const admin = { companyId: 'company-1' } as never;

async function readAll(
  inbox: InboxService,
  query: ListAllInboxConversationsQuery,
) {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await inbox.listConversations(admin, { ...query, cursor });
    seen.push(...result.items.map((item) => `${item.platform}:${item.id}`));
    if (!result.nextCursor) return seen;
    cursor = result.nextCursor;
  }
  throw new Error('did not finish');
}

const room = (
  n: number,
  minute: number,
  status = 'open',
  unreadCount = 0,
): Row => ({ id: uuid(n), lastMessageAt: at(minute), status, unreadCount });

describe('InboxService.listConversations', () => {
  const line = [
    room(1, 10),
    room(2, 30, 'waiting_admin'),
    room(3, 50, 'open', 2),
    room(4, 5, 'waiting_admin', 1),
    room(5, 45, 'done'),
  ];
  const facebook = [
    room(11, 40),
    room(12, 20, 'waiting_admin', 3),
    room(13, 50),
    room(14, 1),
    room(15, 2, 'done', 1),
  ];

  it('pages both channels as one list: waiting first, each group newest first', async () => {
    const { inbox } = service(line, facebook);
    await expect(readAll(inbox, { limit: 3 })).resolves.toEqual([
      `line:${uuid(2)}`,
      `facebook:${uuid(12)}`,
      `line:${uuid(4)}`,
      // same lastMessageAt: higher id first, across tables
      `facebook:${uuid(13)}`,
      `line:${uuid(3)}`,
      `line:${uuid(5)}`,
      `facebook:${uuid(11)}`,
      `line:${uuid(1)}`,
      `facebook:${uuid(15)}`,
      `facebook:${uuid(14)}`,
    ]);
  });

  it('pages oldest first inside each group when asked', async () => {
    const { inbox } = service(line, facebook);
    await expect(
      readAll(inbox, { limit: 2, order: 'oldest' }),
    ).resolves.toEqual([
      `line:${uuid(4)}`,
      `facebook:${uuid(12)}`,
      `line:${uuid(2)}`,
      `facebook:${uuid(14)}`,
      `facebook:${uuid(15)}`,
      `line:${uuid(1)}`,
      `facebook:${uuid(11)}`,
      `line:${uuid(5)}`,
      `line:${uuid(3)}`,
      `facebook:${uuid(13)}`,
    ]);
  });

  it('filters the whole tables, not a loaded page', async () => {
    const { inbox } = service(line, facebook);
    await expect(
      readAll(inbox, { limit: 1, status: 'waiting_admin' }),
    ).resolves.toEqual([
      `line:${uuid(2)}`,
      `facebook:${uuid(12)}`,
      `line:${uuid(4)}`,
    ]);
    await expect(readAll(inbox, { limit: 1, unread: true })).resolves.toEqual([
      `facebook:${uuid(12)}`,
      `line:${uuid(4)}`,
      `line:${uuid(3)}`,
      `facebook:${uuid(15)}`,
    ]);
  });

  it('keeps open and done apart', async () => {
    const { inbox } = service(line, facebook);
    await expect(readAll(inbox, { limit: 1, status: 'done' })).resolves.toEqual(
      [`line:${uuid(5)}`, `facebook:${uuid(15)}`],
    );
    await expect(readAll(inbox, { limit: 2, status: 'open' })).resolves.toEqual(
      [
        `facebook:${uuid(13)}`,
        `line:${uuid(3)}`,
        `facebook:${uuid(11)}`,
        `line:${uuid(1)}`,
        `facebook:${uuid(14)}`,
      ],
    );
  });

  it('reads only the chosen channel', async () => {
    const { inbox, lineService, channelService, scopes } = service(
      line,
      facebook,
    );
    await expect(
      readAll(inbox, { limit: 10, channel: 'line' }),
    ).resolves.toEqual([
      `line:${uuid(2)}`,
      `line:${uuid(4)}`,
      `line:${uuid(3)}`,
      `line:${uuid(5)}`,
      `line:${uuid(1)}`,
    ]);
    expect(channelService.findInboxRooms).not.toHaveBeenCalled();
    expect(scopes.forAdmin).not.toHaveBeenCalled();

    lineService.findInboxRooms.mockClear();
    await expect(
      readAll(inbox, { limit: 10, channel: 'facebook', status: 'open' }),
    ).resolves.toEqual([
      `facebook:${uuid(13)}`,
      `facebook:${uuid(11)}`,
      `facebook:${uuid(14)}`,
    ]);
    expect(lineService.findInboxRooms).not.toHaveBeenCalled();
  });
});

describe('InboxService.countConversations', () => {
  it('returns all channels summed, then each channel', async () => {
    const { inbox, lineService, channelService } = service([], []);
    const lineCounts = toInboxRoomCounts(
      [
        { status: 'open', _count: { _all: 5 } },
        { status: 'waiting_admin', _count: { _all: 2 } },
        { status: 'done', _count: { _all: 3 } },
      ],
      3,
    );
    const facebookCounts = toInboxRoomCounts(
      [{ status: 'waiting_admin', _count: { _all: 4 } }],
      1,
    );
    Object.assign(lineService, {
      countInboxRooms: jest.fn(() => Promise.resolve(lineCounts)),
    });
    Object.assign(channelService, {
      countInboxRooms: jest.fn(() => Promise.resolve(facebookCounts)),
    });

    await expect(inbox.countConversations(admin)).resolves.toEqual({
      allChannels: {
        all: 14,
        unread: 4,
        status: { waitingAdmin: 6, open: 5, done: 3 },
      },
      lineChannels: {
        all: 10,
        unread: 3,
        status: { waitingAdmin: 2, open: 5, done: 3 },
      },
      facebookChannels: {
        all: 4,
        unread: 1,
        status: { waitingAdmin: 4, open: 0, done: 0 },
      },
    });
  });
});

describe('roomStatusWhere', () => {
  it('narrows the non-waiting group to the asked status', () => {
    expect(roomStatusWhere(true)).toEqual({ status: 'waiting_admin' });
    expect(roomStatusWhere(true, 'waiting_admin')).toEqual({
      status: 'waiting_admin',
    });
    expect(roomStatusWhere(false)).toEqual({
      status: { not: 'waiting_admin' },
    });
    expect(roomStatusWhere(false, 'open')).toEqual({ status: 'open' });
    expect(roomStatusWhere(false, 'done')).toEqual({ status: 'done' });
  });
});

describe('afterRoom', () => {
  const cursor = { lastMessageAt: at(10), id: uuid(1) };
  it('keys past the cursor in the chosen order', () => {
    expect(afterRoom(cursor)).toEqual({
      OR: [
        { lastMessageAt: { lt: cursor.lastMessageAt } },
        { lastMessageAt: cursor.lastMessageAt, id: { lt: cursor.id } },
      ],
    });
    expect(afterRoom(cursor, 'oldest')).toEqual({
      OR: [
        { lastMessageAt: { gt: cursor.lastMessageAt } },
        { lastMessageAt: cursor.lastMessageAt, id: { gt: cursor.id } },
      ],
    });
  });
});

describe('listAllInboxConversationsQuerySchema', () => {
  const parse = (raw: unknown) =>
    listAllInboxConversationsQuerySchema.safeParse(raw);

  it('reads the dashboard query string', () => {
    expect(
      parse({
        channel: 'facebook',
        status: 'done',
        unread: 'true',
        q: '  somchai ',
        order: 'oldest',
        limit: '20',
      }),
    ).toEqual({
      success: true,
      data: {
        channel: 'facebook',
        status: 'done',
        unread: true,
        q: 'somchai',
        order: 'oldest',
        limit: 20,
      },
    });
    expect(parse(undefined).success).toBe(true);
    expect(parse({ channel: '', q: '' })).toEqual({ success: true, data: {} });
  });

  it('rejects values the list cannot honour', () => {
    expect(parse({ channel: 'tiktok' }).success).toBe(false);
    expect(parse({ order: 'random' }).success).toBe(false);
    expect(parse({ status: 'closed' }).success).toBe(false);
    expect(parse({ limit: '500' }).success).toBe(false);
    expect(parse({ q: 'x'.repeat(101) }).success).toBe(false);
  });
});

describe('updateRoomStatusSchema', () => {
  it('lets an admin set open or done, not waiting_admin', () => {
    expect(updateRoomStatusSchema.safeParse({ status: 'done' }).success).toBe(
      true,
    );
    expect(updateRoomStatusSchema.safeParse({ status: 'open' }).success).toBe(
      true,
    );
    expect(
      updateRoomStatusSchema.safeParse({ status: 'waiting_admin' }).success,
    ).toBe(false);
    expect(updateRoomStatusSchema.safeParse({}).success).toBe(false);
  });
});
