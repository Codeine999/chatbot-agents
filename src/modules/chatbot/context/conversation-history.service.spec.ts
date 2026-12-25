import { memoryPrisma } from '../../../../test/helpers/memory-prisma';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  ConversationHistoryService,
  historyBefore,
  type StoredRow,
} from './conversation-history.service';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 5, 12, minute));

let nextId = 0;
const row = (
  sender: StoredRow['sender'],
  text: string | null,
  minute: number,
  extra: Partial<StoredRow> = {},
): StoredRow => ({
  id: `r${(nextId += 1)}`,
  sender,
  messageType: 'TEXT',
  text,
  createdAt: at(minute),
  ...extra,
});

const said = (lines: ReturnType<typeof historyBefore>) =>
  lines.map((line) => [line.speaker, line.text]);

describe('historyBefore', () => {
  it('ends just before the row of the message being answered, oldest first', () => {
    const lines = historyBefore(
      [
        // A burst: this arrived after the message being answered.
        row('USER', 'ส่วนอันนี้คือสลิปที่2ค่ะ', 34, { id: 'b' }),
        row('USER', 'อันนี้คือสลิปรอบแรกที่หนูจอง', 33, { id: 'a' }),
        row('USER', null, 32, { messageType: 'IMAGE' }),
        row('AI', 'รับทราบค่ะ เดี๋ยวแอดมินจะเข้ามาดูแลให้นะคะ', 31),
        row('USER', 'รอบแรก4คน รอบที่2 2คนค่ะ', 30),
      ],
      'a',
    );

    expect(said(lines)).toEqual([
      ['customer', 'รอบแรก4คน รอบที่2 2คนค่ะ'],
      ['bot', 'รับทราบค่ะ เดี๋ยวแอดมินจะเข้ามาดูแลให้นะคะ'],
      ['customer', '[ส่งรูปภาพ]'],
    ]);
  });

  it('keeps PDF file messages as a placeholder so clarify sees them', () => {
    const lines = historyBefore(
      [
        row('USER', 'ช่วยดูอันนี้หน่อยค่ะ', 2, { id: 'cur' }),
        row('USER', null, 1, { messageType: 'FILE' }),
      ],
      'cur',
    );

    expect(said(lines)).toEqual([['customer', '[ส่งไฟล์เอกสาร]']]);
  });

  it('finds the message by id when the customer sent the same words twice', () => {
    const lines = historyBefore(
      [
        row('USER', 'อันนี้ค่ะ', 40, { id: 'B' }),
        row('USER', null, 39, { messageType: 'IMAGE' }),
        row('USER', 'อันนี้ค่ะ', 38, { id: 'A' }),
        row('USER', 'รอบแรก4คน รอบที่2 2คนค่ะ', 37),
      ],
      'A',
    );

    expect(said(lines)).toEqual([['customer', 'รอบแรก4คน รอบที่2 2คนค่ะ']]);
  });

  it('gives no history when the current message is not among the rows', () => {
    expect(historyBefore([row('USER', 'สวัสดีค่ะ', 1)], 'missing')).toEqual([]);
  });

  it('names admin replies and skips replies that never reached the customer', () => {
    const lines = historyBefore(
      [
        row('USER', 'อันนี้ด้วยค่ะ', 10, { id: 'cur' }),
        row('AI', 'ข้อความที่ยังส่งไม่ถึง', 9, { undelivered: true }),
        row('ADMIN', 'ส่งสลิปมาได้เลยค่ะ', 8),
      ],
      'cur',
    );

    expect(lines).toEqual([
      { speaker: 'admin', text: 'ส่งสลิปมาได้เลยค่ะ', at: at(8).getTime() },
    ]);
  });

  it('stops at a registration reply so the form never reaches a prompt', () => {
    const lines = historyBefore(
      [
        row('USER', 'อันนี้เลื่อนได้ไหมคะ', 20, { id: 'cur' }),
        row('AI', 'สวัสดีค่ะ', 19),
        row('SYSTEM', 'สมัครสมาชิกสำเร็จค่ะ', 18, { registration: true }),
        row('USER', 'สมชาย ใจดี กสิกร 1234567890', 17),
      ],
      'cur',
    );

    expect(said(lines)).toEqual([['bot', 'สวัสดีค่ะ']]);
  });

  it('keeps at most eight lines and nothing older than six hours before the message', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      row('USER', `ข้อความ ${i}`, 50 - i),
    );
    expect(
      historyBefore([row('USER', 'อันนี้', 51, { id: 'cur' }), ...many], 'cur'),
    ).toHaveLength(8);

    const old = historyBefore(
      [
        row('USER', 'อันนี้', 0, { id: 'cur' }),
        {
          ...row('USER', 'เมื่อวาน', 0),
          createdAt: new Date(at(0).getTime() - 7 * 3600_000),
        },
      ],
      'cur',
    );
    expect(old).toEqual([]);
  });

  describe('limits for the query rewrite', () => {
    const THIRTY_MIN = 30 * 60_000;
    const rows = (...older: StoredRow[]) => [
      row('USER', 'ราคา', 100, { id: 'cur' }),
      ...older,
    ];

    it('measures the window from the message being answered, not from the newest older line', () => {
      // The nearest older line is 40 minutes before "ราคา": another visit.
      expect(
        historyBefore(rows(row('USER', 'รถไปภูเก็ตมีรอบไหนบ้าง', 60)), 'cur', {
          windowMs: THIRTY_MIN,
        }),
      ).toEqual([]);

      const lines = historyBefore(
        rows(
          row('AI', 'ออก 08.00 ค่ะ', 99),
          row('USER', 'รถไปภูเก็ตมีรอบไหนบ้าง', 70),
          // 32 minutes before: past the window, and so is everything older.
          row('USER', 'เมื่อวานถามเรื่องกระบี่', 68),
          row('USER', 'ก่อนหน้านั้นอีก', 69 - 1),
        ),
        'cur',
        { windowMs: THIRTY_MIN },
      );
      expect(said(lines)).toEqual([
        ['customer', 'รถไปภูเก็ตมีรอบไหนบ้าง'],
        ['bot', 'ออก 08.00 ค่ะ'],
      ]);
    });

    it('never reads rows from before the context was cleared', () => {
      const lines = historyBefore(
        rows(
          row('AI', 'เลือกเมนูได้เลยค่ะ', 98),
          // The reset is stored at the moment of the clear, after this reply.
          row('USER', 'รถไปภูเก็ตมีรอบไหนบ้าง', 96),
          row('USER', 'ขอรายการเมนู', 95),
        ),
        'cur',
        { since: at(97).getTime() },
      );

      expect(said(lines)).toEqual([['bot', 'เลือกเมนูได้เลยค่ะ']]);
    });

    it('keeps at most the requested number of lines, newest first kept', () => {
      const many = Array.from({ length: 9 }, (_, i) =>
        row('USER', `ข้อความ ${i}`, 99 - i),
      );
      const lines = historyBefore(rows(...many), 'cur', { maxLines: 6 });

      expect(lines).toHaveLength(6);
      expect(lines.at(-1)?.text).toBe('ข้อความ 0');
    });

    it('uses the old six hours and eight lines when no limit is given', () => {
      expect(
        historyBefore(rows(row('USER', 'ผ่านมาสองชั่วโมง', 100 - 120)), 'cur'),
      ).toHaveLength(1);
    });
  });

  it('redacts personal data the customer typed', () => {
    const [line] = historyBefore(
      [
        row('USER', 'อันนี้', 2, { id: 'cur' }),
        row('USER', 'เลขบัตร 1234567890123', 1),
      ],
      'cur',
    );

    expect(line.text).not.toContain('1234567890123');
  });

  it("redacts the customer's phone echoed by the bot but keeps the shop's own number", () => {
    const lines = historyBefore(
      [
        row('USER', 'อันนี้ค่ะ', 5, { id: 'cur' }),
        row('AI', 'รับเบอร์ 0812345678 แล้วค่ะ โทรสอบถามได้ที่ 021234567', 4),
        row('USER', 'เบอร์ 0812345678 ค่ะ', 3),
      ],
      'cur',
    );

    const bot = lines.find((line) => line.speaker === 'bot');
    expect(bot?.text).not.toContain('0812345678');
    expect(bot?.text).toContain('021234567');
  });

  it('reads the same rows when the turn is retried after more messages arrived', () => {
    const before = [
      row('USER', 'อันนี้ด้วยค่ะ', 5, { id: 'cur' }),
      row('USER', 'สวัสดีค่ะ', 4),
    ];
    const later = [row('USER', 'ยังคะ', 6), ...before];

    expect(historyBefore(later, 'cur')).toEqual(historyBefore(before, 'cur'));
  });
});

describe('ConversationHistoryService', () => {
  const MESSAGE_ID = '11111111-2222-4333-8444-555555555555';

  const prismaWith = () => {
    const lineAnchor = jest.fn(() =>
      Promise.resolve({ id: 'l-cur', createdAt: at(2) }),
    );
    const lineRows = jest.fn(() =>
      Promise.resolve([
        { ...row('USER', 'อันนี้', 2, { id: 'l-cur' }), deliveryId: null },
        { ...row('SYSTEM', 'สมัครสำเร็จ', 1), deliveryId: 'd-reg' },
        { ...row('USER', 'ชื่อ สมชาย', 0), deliveryId: null },
      ]),
    );
    const deliveries = jest.fn(() =>
      Promise.resolve([
        { id: 'd-reg', context: { response: { source: 'REGISTRATION' } } },
      ]),
    );
    const channelAnchor = jest.fn(() =>
      Promise.resolve({ id: MESSAGE_ID, createdAt: at(2) }),
    );
    const channelRows = jest.fn(() =>
      Promise.resolve([
        {
          ...row('USER', 'อันนี้', 2, { id: MESSAGE_ID }),
          status: 'PROCESSING',
        },
        { ...row('AI', 'ยังส่งอยู่', 1), status: 'PENDING' },
        { ...row('AI', 'ส่งแล้ว', 0), status: 'SENT' },
      ]),
    );
    return {
      prisma: {
        lineChatHistory: { findFirst: lineAnchor, findMany: lineRows },
        lineDelivery: { findMany: deliveries },
        channelMessage: { findFirst: channelAnchor, findMany: channelRows },
      } as unknown as PrismaService,
      lineAnchor,
      lineRows,
      channelAnchor,
      channelRows,
    };
  };

  it('finds a LINE message by its webhook event id and reads LIVE rows only', async () => {
    const m = prismaWith();

    const lines = await new ConversationHistoryService(m.prisma).recent({
      conversationId: 'c1',
      turnId: 'evt-1',
    });

    const [anchorQuery] = m.lineAnchor.mock.calls[0] as unknown as [
      { where: Record<string, unknown> },
    ];
    expect(anchorQuery.where).toMatchObject({
      conversationId: 'c1',
      source: 'LIVE',
      rawEvent: { path: ['webhookEventId'], equals: 'evt-1' },
    });
    const [rowsQuery] = m.lineRows.mock.calls[0] as unknown as [
      { where: { source: string; createdAt: { lte: Date } }; orderBy: unknown },
    ];
    expect(rowsQuery.where.source).toBe('LIVE');
    expect(rowsQuery.where.createdAt.lte).toEqual(at(2));
    expect(rowsQuery.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    // The registration reply and the form before it are cut.
    expect(lines).toEqual([]);
    expect(m.channelAnchor).not.toHaveBeenCalled();
  });

  it('asks the database only for rows inside the window and after the last context reset', async () => {
    const m = prismaWith();
    const service = new ConversationHistoryService(m.prisma);
    const rowsFrom = (call: number) =>
      (
        m.lineRows.mock.calls[call] as unknown as [
          { where: { createdAt: { gte: Date } }; take: number },
        ]
      )[0];

    await service.recent({
      conversationId: 'c1',
      turnId: 'evt-1',
      windowMs: 30 * 60_000,
    });
    // The anchor is at minute 2: thirty minutes before it.
    expect(rowsFrom(0).where.createdAt.gte).toEqual(
      new Date(at(2).getTime() - 30 * 60_000),
    );

    await service.recent({
      conversationId: 'c1',
      turnId: 'evt-1',
      windowMs: 30 * 60_000,
      since: at(1).getTime(),
    });
    // A reset later than the window start wins, and the reset row itself is out.
    expect(rowsFrom(1).where.createdAt.gte).toEqual(
      new Date(at(1).getTime() + 1),
    );

    await service.recent({ conversationId: 'c1', turnId: 'evt-1' });
    // Nothing asked for: the six hours clarify has always used.
    expect(rowsFrom(2).where.createdAt.gte).toEqual(
      new Date(at(2).getTime() - 6 * 3600_000),
    );
  });

  it('finds a Facebook message by the id in its turn id and skips unsent replies', async () => {
    const m = prismaWith();

    const lines = await new ConversationHistoryService(m.prisma).recent({
      channel: 'FACEBOOK',
      conversationId: 'c1',
      turnId: `fb:${MESSAGE_ID}`,
    });

    expect(m.channelAnchor).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: MESSAGE_ID, conversationId: 'c1', sender: 'USER' },
      }),
    );
    expect(m.channelRows).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(said(lines)).toEqual([['bot', 'ส่งแล้ว']]);
  });

  it('gives no history for a turn id of another channel', async () => {
    const m = prismaWith();

    await expect(
      new ConversationHistoryService(m.prisma).recent({
        channel: 'FACEBOOK',
        conversationId: 'c1',
        turnId: `app:${MESSAGE_ID}`,
      }),
    ).resolves.toEqual([]);
    expect(m.channelAnchor).not.toHaveBeenCalled();
    expect(m.channelRows).not.toHaveBeenCalled();
  });

  it('gives no history when the current message is not found', async () => {
    const m = prismaWith();
    m.lineAnchor.mockResolvedValueOnce(null as never);

    await expect(
      new ConversationHistoryService(m.prisma).recent({
        conversationId: 'c1',
        turnId: 'evt-1',
      }),
    ).resolves.toEqual([]);
    expect(m.lineRows).not.toHaveBeenCalled();
  });

  it('a room-less turn or a failed read gives no history instead of failing the turn', async () => {
    const m = prismaWith();
    m.channelRows.mockRejectedValueOnce(new Error('db down'));
    const service = new ConversationHistoryService(m.prisma);

    await expect(service.recent({ turnId: 'evt-1' })).resolves.toEqual([]);
    await expect(service.recent({ conversationId: 'c1' })).resolves.toEqual([]);
    await expect(
      service.recent({
        channel: 'APP',
        conversationId: 'c1',
        turnId: `app:${MESSAGE_ID}`,
      }),
    ).resolves.toEqual([]);
  });
});

describe('history of a grouped turn', () => {
  const MESSAGE_ID = '11111111-2222-4333-8444-555555555555';
  const day = (minutes: number) =>
    new Date(Date.now() - (60 - minutes) * 60_000);

  /** Previous question, two members of this turn, the reply that crossed them. */
  const room = () => {
    const db = memoryPrisma();
    const message = (
      id: string,
      sender: 'USER' | 'AI' | 'ADMIN',
      text: string,
      minute: number,
    ) => ({
      id,
      conversationId: 'room',
      sender,
      text,
      messageType: 'TEXT',
      status: sender === 'USER' ? 'PROCESSING' : 'SENT',
      lineMessageId: sender === 'USER' ? `line-${id}` : null,
      rawEvent: { webhookEventId: `event-${id}` },
      source: 'LIVE',
      deliveryId: null,
      createdAt: day(minute),
    });
    const rows = [
      message('before', 'USER', 'รถออกกี่โมง', 1),
      message('member', 'USER', 'ราคาเท่าไร', 2),
      message(MESSAGE_ID, 'USER', 'มีห้องน้ำไหม', 4),
      message('reply', 'AI', 'ออกสองทุ่มค่ะ', 5),
      message('after', 'USER', 'ขอบคุณ', 6),
      message('late', 'AI', 'ยินดีค่ะ', 9),
    ];
    db.lineChatHistory.rows.push(...rows.map((row) => ({ ...row })));
    db.channelMessage.rows.push(...rows.map((row) => ({ ...row })));
    return db;
  };
  const service = (db: ReturnType<typeof room>, grouped: boolean) =>
    new ConversationHistoryService(
      db as never,
      {
        // eslint-disable-next-line @typescript-eslint/require-await
        group: async (key: string) =>
          grouped
            ? {
                members: [
                  {
                    key: 'm',
                    sourceId: key.startsWith('event-')
                      ? 'line-member'
                      : 'member',
                  },
                  { key, sourceId: null },
                ],
                frozenAt: day(7),
              }
            : null,
      } as never,
    );

  it.each([
    ['LINE' as const, `event-${MESSAGE_ID}`],
    ['FACEBOOK' as const, `fb:${MESSAGE_ID}`],
  ])(
    'on %s leaves members out and keeps the reply that crossed them',
    async (channel, turnId) => {
      const params = { channel, conversationId: 'room', turnId };
      const texts = async (grouped: boolean) =>
        (await service(room(), grouped).recent(params)).map((l) => l.text);
      expect(await texts(true)).toEqual(['รถออกกี่โมง', 'ออกสองทุ่มค่ะ']);
      expect(await texts(false)).toEqual(['รถออกกี่โมง', 'ราคาเท่าไร']);
    },
  );
});
