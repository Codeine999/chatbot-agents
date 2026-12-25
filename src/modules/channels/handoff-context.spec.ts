import { NotificationService } from '../admin/notification/notification.service';
import { ChannelStoreHandoff } from './core/channel-handoff.handler';
import { LineHandoffHandler } from './line/handoff/line-handoff.handler';

const CONTACT = '00000000-0000-4000-8000-000000000001';
const context = (eventId: string, question: string) => ({
  eventId,
  question,
  summary: `สรุป: ${question}`,
});

function notifications() {
  type Row = Record<string, unknown> & {
    metadata: Record<string, unknown>;
    isRead: boolean;
  };
  const rows: Row[] = [];
  const gateway = {
    emitAdminNotification: jest.fn(),
    emitAdminNotificationUpdated: jest.fn(),
  };
  // What the lock query returns; a test may change the row under it.
  const lock = {
    sql: [] as string[],
    before: () => {},
    committed: false,
  };
  const tx = {
    $queryRaw: (strings: TemplateStringsArray) => {
      lock.sql.push(strings.join('?'));
      lock.before();
      const row = rows.at(-1);
      return Promise.resolve(row ? [{ ...row }] : []);
    },
    adminNotification: {
      update: jest.fn(({ data }: { data: Partial<Row> }) => {
        Object.assign(rows.at(-1)!, data);
        return Promise.resolve({ ...rows.at(-1) });
      }),
    },
  };
  const prisma = {
    $transaction: async <T>(work: (client: typeof tx) => Promise<T>) => {
      lock.committed = false;
      const result = await work(tx);
      lock.committed = true;
      return result;
    },
    lineConversation: {
      findFirst: () => Promise.resolve(null),
      updateMany: jest.fn(),
      count: jest.fn(() => Promise.resolve(1)),
    },
    adminNotification: {
      create: ({ data }: { data: Row }) => {
        const row = { ...data, id: `n${rows.length}`, isRead: false };
        rows.push(row);
        return Promise.resolve(row);
      },
    },
  };
  const service = new NotificationService(prisma as never, gateway as never);
  return { service, prisma, gateway, rows, lock, tx };
}

describe('LINE handoff with context', () => {
  const setup = () => {
    const n = notifications();
    const handler = new LineHandoffHandler(
      {} as never,
      n.prisma as never,
      n.service,
      { get: () => Promise.resolve(undefined) } as never,
    );
    n.prisma.lineConversation.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    return { ...n, handler };
  };

  it('creates on the first question and appends later ones once', async () => {
    const { handler, rows, gateway } = setup();
    await expect(
      handler.requestAdmin('U1', context('e1', 'ข้อแรก 081-234-5678')),
    ).resolves.toBe('REQUESTED');
    expect(rows[0].metadata).toMatchObject({
      questions: [
        {
          question: 'ข้อแรก [REDACTED_PHONE]',
        },
      ],
    });

    for (const id of ['e2', 'e2', 'e1'])
      await expect(
        handler.requestAdmin('U1', context(id, `ข้อ ${id}`)),
      ).resolves.toBe('ALREADY_WAITING');

    expect(rows).toHaveLength(1);
    expect(rows[0].metadata.questions).toMatchObject([
      { eventId: 'e1' },
      { question: 'ข้อ e2', summary: 'สรุป: ข้อ e2' },
    ]);
    expect(rows[0].metadata.questions).toHaveLength(2);
    expect(gateway.emitAdminNotification).toHaveBeenCalledTimes(1);
    expect(gateway.emitAdminNotificationUpdated).toHaveBeenCalledTimes(1);
  });

  it('creates a new notification once the old one was read, keeping ten', async () => {
    const { handler, rows } = setup();
    await handler.requestAdmin('U1', context('e1', 'หนึ่ง'));
    rows[0].isRead = true;
    // A retry of the turn already listed must not ring again.
    await handler.requestAdmin('U1', context('e1', 'หนึ่ง'));
    expect(rows).toHaveLength(1);
    for (let i = 2; i <= 14; i += 1)
      await handler.requestAdmin('U1', context(`e${i}`, `ข้อ ${i}`));
    expect(rows).toHaveLength(2);
    expect(rows[1].metadata.questions).toHaveLength(10);
  });

  it('without context keeps the old notification and appends nothing', async () => {
    const { handler, rows, gateway } = setup();
    await handler.requestAdmin('U1');
    await handler.requestAdmin('U1');
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0].metadata)).not.toContain('questions');
    expect(gateway.emitAdminNotificationUpdated).not.toHaveBeenCalled();
  });
});

describe('appending to a notification', () => {
  const create = async () => {
    const n = notifications();
    await n.service.notifyAdminRequired(
      { userId: 'U1', flow: 'CONTACT_ADMIN', step: 'x', status: 'ACTIVE' },
      context('e1', 'หนึ่ง'),
    );
    return n;
  };

  it('locks the row, writes in the transaction and emits after commit', async () => {
    const n = await create();
    let committedAtEmit = false;
    n.gateway.emitAdminNotificationUpdated.mockImplementation(() => {
      committedAtEmit = n.lock.committed;
    });
    await expect(
      n.service.appendHandoffContext('U1', context('e2', 'สอง')),
    ).resolves.toBe(true);
    expect(n.lock.sql[0]).toContain('FOR UPDATE');
    expect(n.lock.sql[0]).toContain('"isRead"');
    expect(n.tx.adminNotification.update).toHaveBeenCalledTimes(1);
    expect(committedAtEmit).toBe(true);
  });

  it('returns false when the row was read before the lock was granted', async () => {
    const n = await create();
    n.lock.before = () => {
      n.rows[0].isRead = true;
    };
    await expect(
      n.service.appendHandoffContext('U1', context('e2', 'สอง')),
    ).resolves.toBe(false);
    expect(n.tx.adminNotification.update).not.toHaveBeenCalled();
    expect(n.gateway.emitAdminNotificationUpdated).not.toHaveBeenCalled();
  });

  it('keeps the last ten questions, newest last', async () => {
    const n = await create();
    for (let i = 2; i <= 11; i += 1)
      await n.service.appendHandoffContext('U1', context(`e${i}`, `ข้อ ${i}`));
    const ids = (n.rows[0].metadata.questions as { eventId: string }[]).map(
      (entry) => entry.eventId,
    );
    expect(ids).toEqual(Array.from({ length: 10 }, (_, i) => `e${i + 2}`));
  });
});

describe('stored-channel handoff with context', () => {
  it('appends for a waiting room', async () => {
    const service = {
      appendHandoffContext: jest.fn(() => Promise.resolve(true)),
      notifyChannelAdminRequired: jest.fn(),
    };
    const handoff = new ChannelStoreHandoff(
      {} as never,
      {
        channelConversation: {
          updateMany: () => Promise.resolve({ count: 0 }),
          count: () => Promise.resolve(1),
        },
      } as never,
      service as never,
      {} as never,
    );
    await expect(
      handoff.requestAdmin('APP', CONTACT, `app:${CONTACT}`, context('e', 'q')),
    ).resolves.toBe('ALREADY_WAITING');
    expect(service.appendHandoffContext).toHaveBeenCalledWith(
      `app:${CONTACT}`,
      context('e', 'q'),
    );
    expect(service.notifyChannelAdminRequired).not.toHaveBeenCalled();
  });
});
