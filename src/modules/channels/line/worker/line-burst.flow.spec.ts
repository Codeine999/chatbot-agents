/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
// Hand-made fakes: untyped and async to match what they stand in for.
import { Logger } from '@nestjs/common';
import { JobClock } from '../../../../../test/helpers/job-clock';
import { memoryPrisma } from '../../../../../test/helpers/memory-prisma';
import { RetryableAiProviderException } from '../../../../ai-provider/errors/ai-provider-error';
import { RuleIntentService } from '../../../chatbot/intent/rule-intent.service';
import { TurnBurstService } from '../../../conversation/burst/turn-burst.service';
import { TurnStandaloneService } from '../../../conversation/burst/turn-standalone.service';
import { MessageProcessorService } from '../../../conversation/message/message-processor.service';
import { chatEventsWorkerSettings } from '../../../conversation/queue/chat-events.queue';
import { DecisionTurnRecorder } from '../../../decision-log/decision-turn.recorder';
import { ChatEventsProcessor } from '../../chat-events.processor';
import { LineChannelAdapter } from '../line-channel.adapter';
import { LineWebhookService } from '../line-webhook.service';
import { LineBurstService } from './line-burst.service';
import { LineEventsProcessor } from './line-events.processor';

type Turn = {
  turnId: string;
  text: string;
  questions?: readonly string[];
  joinedMessages?: number;
  at: number;
  kind: string;
};

function harness(env: Record<string, string> = {}) {
  const values: Record<string, string> = {
    TURN_BURST_QUIET_MS: '2000',
    ...env,
  };
  const config = { get: (key: string) => values[key] } as never;
  const db = memoryPrisma();
  const burst = new TurnBurstService(db as never, config);
  const turns: Turn[] = [];
  const replies: { key: string; replyToken: string; text: string }[] = [];
  const hooks: {
    during?: (turn: Turn) => Promise<void>;
    fail?: () => Error | undefined;
    register?: boolean;
    abuse?: boolean;
    banned?: boolean;
  } = {};

  const chatbot = {
    handle: async (kind: string, request: any) => {
      const turn = { ...request, kind, at: Date.now() } as Turn;
      turns.push(turn);
      await hooks.during?.(turn);
      const failure = hooks.fail?.();
      if (failure) throw failure;
      return {
        text: `reply ${turns.length}`,
        source: 'AI',
        contextPolicy: 'INCLUDE',
      };
    },
    handleTextMessage: (r: unknown) => chatbot.handle('text', r),
    handleImageMessage: (r: unknown) => chatbot.handle('image', r),
    handleStickerMessage: (r: unknown) => chatbot.handle('sticker', r),
  };
  const processor = new MessageProcessorService(
    chatbot as never,
    { load: async () => [], clear: async () => undefined } as never,
    new DecisionTurnRecorder(),
    { isPaused: async () => false } as never,
  );
  const sessions = {
    isMuted: async () => false,
    get: async () =>
      hooks.register ? { flow: 'REGISTER', status: 'ACTIVE' } : undefined,
  };
  const richMenu = {
    byLabel: (text: string) => (text === 'ตารางรถ' ? { key: 'm' } : null),
    byPostbackData: () => undefined,
  };
  const delivery = {
    deliver: async (id: string) => {
      const row = db.lineDelivery.rows.find((r) => r.id === id)!;
      if (row.sent) return;
      row.sent = true;
      replies.push({
        key: row.key,
        replyToken: row.replyToken,
        text: row.text,
      });
    },
  };
  const loading = jest.fn(async () => undefined);
  const adapter = new LineChannelAdapter(
    db as never,
    { startLoading: loading } as never,
    { getProfile: async () => undefined } as never,
    delivery as never,
    richMenu as never,
    sessions as never,
    { fetchAndKeep: jest.fn() } as never,
    { fetchAndKeep: jest.fn() } as never,
    undefined,
    burst,
  );
  db.lineMember.rows.push({ id: 'member-1', lineUserId: 'U1' });
  const webhooks = new LineWebhookService(
    db as never,
    processor,
    adapter,
    {} as never,
    delivery as never,
    sessions as never,
    {} as never,
    {} as never,
  );
  const grouping = new LineBurstService(
    burst,
    webhooks,
    new TurnStandaloneService(
      richMenu as never,
      new RuleIntentService(),
      sessions as never,
    ),
  );
  const consume = jest.fn(async () => ({ allowed: !hooks.abuse }));
  const clock: JobClock = new JobClock((job, token) =>
    worker.process(job, token),
  );
  const line = new LineEventsProcessor(
    webhooks,
    { consume } as never,
    {
      isBanned: async () => Boolean(hooks.banned),
      addStrike: async () => undefined,
    } as never,
    { check: async () => ({ spam: false }) } as never,
    { add: clock.add } as never,
    config,
    grouping,
  );
  const worker = new ChatEventsProcessor(line, {} as never, config);

  let sequence = 0;
  const event = (message: any, extra: Record<string, unknown> = {}) => {
    const n = ++sequence;
    return {
      webhookEventId: `event-${n}`,
      type: 'message',
      timestamp: Date.now(),
      replyToken: `token-${n}`,
      source: { type: 'user', userId: 'U1' },
      message: { id: `message-${n}`, ...message },
      ...extra,
    } as any;
  };
  const push = (e: any) =>
    clock.add('process-line-event', { event: e }, { jobId: e.webhookEventId });
  const send = async (text: string) => {
    const e = event({ type: 'text', text });
    await push(e);
    await clock.advance(0);
    return e;
  };
  /** The recovery sweep, as LineEventsProcessor's timer runs it. */
  const sweep = async () => {
    for (const e of await webhooks.recoverableWebhookEvents())
      await clock.add(
        'retry-line-event',
        { event: e },
        { jobId: `recover-${e.webhookEventId}-${Date.now()}` },
      );
  };
  const statuses = () =>
    db.processedLineWebhookEvent.rows.map((row) => row.status);

  return {
    db,
    burst,
    clock,
    turns,
    replies,
    hooks,
    consume,
    loading,
    event,
    push,
    send,
    sweep,
    statuses,
    webhooks,
    line,
  };
}

describe('LINE burst grouping', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    jest.setSystemTime(new Date('2026-12-25T03:00:00Z'));
    for (const level of ['log', 'warn', 'error', 'debug'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const three = async (h: ReturnType<typeof harness>) => {
    await h.send('ไปเชียงใหม่ราคาเท่าไร');
    await h.clock.advance(600);
    await h.send('รถออกกี่โมง');
    await h.clock.advance(600);
    await h.send('บนรถมีห้องน้ำไหม');
  };

  it('answers 3 texts sent within 1.2 s with one turn and one reply', async () => {
    const h = harness();
    await three(h);
    expect(h.turns).toHaveLength(0);
    // Each is in the inbox at once.
    expect(h.db.lineChatHistory.rows).toHaveLength(3);
    await h.clock.advance(30_000);

    expect(h.turns).toEqual([
      expect.objectContaining({
        turnId: 'event-3',
        text: 'ไปเชียงใหม่ราคาเท่าไร\nรถออกกี่โมง\nบนรถมีห้องน้ำไหม',
        questions: ['ไปเชียงใหม่ราคาเท่าไร', 'รถออกกี่โมง', 'บนรถมีห้องน้ำไหม'],
        joinedMessages: 3,
      }),
    ]);
    expect(h.replies).toEqual([
      expect.objectContaining({ key: 'event-3', replyToken: 'token-3' }),
    ]);
    expect(h.statuses()).toEqual(['COMPLETED']);
    expect(h.db.lineChatHistory.rows).toHaveLength(3);
    expect(h.db.lineConversation.rows[0].unreadCount).toBe(3);
    expect(h.clock.pending).toBe(0);
    // Limits count each message once, however often its job ran.
    expect(h.consume).toHaveBeenCalledTimes(6);
  });

  it('answers a single text once the room is quiet, unchanged', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    await h.clock.advance(1_900);
    expect(h.turns).toHaveLength(0);
    await h.clock.advance(200);
    expect(h.turns).toHaveLength(1);
    expect(h.turns[0].text).toBe('รถออกกี่โมง');
    expect(h.turns[0].questions).toBeUndefined();
    expect(h.turns[0].joinedMessages).toBeUndefined();
    expect(h.loading).toHaveBeenCalled();
  });

  it('keeps a photo after a text as its own turn, in order', async () => {
    const h = harness();
    await h.send('ตั๋วนี้ใช้ได้ไหม');
    await h.clock.advance(300);
    await h.push(h.event({ type: 'image' }));
    await h.clock.advance(30_000);
    expect(h.turns.map((t) => [t.kind, t.turnId])).toEqual([
      ['text', 'event-1'],
      ['image', 'event-2'],
    ]);
    expect(h.clock.pending).toBe(0);
  });

  it.each([
    ['a menu label', 'ตารางรถ'],
    ['a handoff request', 'ขอคุยกับแอดมิน'],
    ['cancel', 'ยกเลิก'],
  ])('does not wait for %s', async (_, text) => {
    const h = harness();
    await h.send(text);
    expect(h.turns).toHaveLength(1);
  });

  it('does not wait for a menu tap', async () => {
    const h = harness();
    await h.push(
      h.event(undefined, {
        type: 'postback',
        message: undefined,
        postback: { data: 'menu=schedule' },
      }),
    );
    await h.clock.advance(0);
    expect(h.turns).toHaveLength(1);
    // Stored once, by the turn.
    expect(h.db.lineChatHistory.rows).toHaveLength(1);
  });

  it('waits for a greeting and joins the question after it', async () => {
    const h = harness();
    await h.send('สวัสดีครับ');
    await h.clock.advance(1_000);
    await h.send('กระเป๋าเอาขึ้นรถได้กี่ใบ');
    await h.clock.advance(30_000);
    expect(h.turns).toEqual([
      expect.objectContaining({
        text: 'กระเป๋าเอาขึ้นรถได้กี่ใบ',
        joinedMessages: 2,
      }),
    ]);
    expect(h.turns[0].questions).toBeUndefined();
  });

  it('gives a text sent during a turn a second turn after it', async () => {
    const h = harness();
    h.hooks.during = async (turn) => {
      if (turn.turnId !== 'event-1') return;
      await h.send('กระเป๋าได้กี่โล');
      await h.clock.advance(10_000);
      expect(h.turns).toHaveLength(1);
    };
    await h.send('รถออกกี่โมง');
    await h.clock.advance(30_000);
    expect(h.turns.map((t) => t.text)).toEqual([
      'รถออกกี่โมง',
      'กระเป๋าได้กี่โล',
    ]);
    expect(h.replies).toHaveLength(2);
    expect(h.clock.pending).toBe(0);
  });

  it('caps the wait while the customer keeps typing', async () => {
    const h = harness();
    const start = Date.now();
    for (let i = 0; i < 9; i++) {
      await h.send(`คำถามที่ ${i}`);
      await h.clock.advance(1_000);
    }
    await h.clock.advance(30_000);
    expect(h.turns[0].at - start).toBeGreaterThanOrEqual(6_000);
    expect(h.turns[0].at - start).toBeLessThanOrEqual(8_000);
    const answered = h.turns.reduce((n, t) => n + (t.joinedMessages ?? 1), 0);
    expect(answered).toBe(9);
    expect(h.clock.pending).toBe(0);
  });

  it('splits over 1000 characters instead of refusing', async () => {
    const h = harness();
    const long = (c: string) => c.repeat(400);
    await h.send(long('ก'));
    await h.send(long('ข'));
    await h.send(long('ค'));
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(2);
    expect(h.turns.every((t) => t.text.length <= 1000)).toBe(true);
    expect(h.turns.map((t) => t.turnId)).toEqual(['event-2', 'event-3']);
  });

  it('retries a failed turn with the same members, turn id and text', async () => {
    const h = harness();
    let failures = 1;
    h.hooks.fail = () =>
      failures-- > 0 ? new RetryableAiProviderException() : undefined;
    await three(h);
    await h.clock.advance(20_000);
    expect(h.clock.jobs.map((e) => e.job.name)).toContain('retry-line-event');
    await h.sweep();
    await h.clock.advance(20_000);
    expect(h.turns).toHaveLength(2);
    expect(h.turns[1]).toEqual(
      expect.objectContaining({
        turnId: h.turns[0].turnId,
        text: h.turns[0].text,
        joinedMessages: 3,
      }),
    );
    expect(h.replies).toHaveLength(1);
    expect(h.statuses()).toEqual(['COMPLETED']);
  });

  it('starts a group that was fixed but never started', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    await h.send('ราคาเท่าไร');
    // Whoever fixed it dies before the leader's job runs: only the rows remain.
    jest.setSystemTime(Date.now() + 2_500);
    await h.burst.next('event-1');
    expect(h.db.chatTurnMessage.rows.map((r) => r.leaderKey)).toEqual([
      'event-2',
      'event-2',
    ]);
    await h.clock.advance(30_000);
    expect(h.turns.map((t) => t.turnId)).toEqual(['event-2']);
    expect(h.clock.pending).toBe(0);
  });

  it('takes over from a worker that died holding the room', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    jest.setSystemTime(Date.now() + 2_500);
    const step = await h.burst.next('event-1');
    expect(step.kind).toBe('RUN');
    await h.clock.advance(60_000);
    expect(h.turns).toHaveLength(0);
    expect(h.clock.pending).toBe(1);
    await h.clock.advance(90_000);
    expect(h.turns).toHaveLength(1);
  });

  it('survives a crash between claiming the event and finishing', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    jest.setSystemTime(Date.now() + 2_500);
    await h.burst.next('event-1');
    await h.webhooks.claimWebhookEvent(h.clock.jobs[0].job.data.event);
    await h.clock.advance(180_000);
    await h.sweep();
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.statuses()).toEqual(['COMPLETED']);
  });

  it('runs one turn when a message has a second job while waiting', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    await h.send('ราคาเท่าไร');
    for (const [i, entry] of [...h.clock.jobs].entries())
      await h.clock.add(
        'retry-line-event',
        { event: entry.job.data.event },
        { jobId: `second-${i}` },
      );
    expect(h.clock.pending).toBe(4);
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.replies).toHaveLength(1);
    expect(h.clock.pending).toBe(0);
  });

  it('runs one turn when two workers fix the group at once', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    await h.send('ราคาเท่าไร');
    jest.setSystemTime(Date.now() + 2_500);
    const steps = await Promise.all([
      h.burst.next('event-2'),
      h.burst.next('event-2'),
      h.burst.next('event-1'),
    ]);
    expect(steps.map((s) => s.kind)).toEqual(['RUN', 'WAIT', 'DONE']);
  });

  it('does nothing for a redelivery after the answer', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    const second = await h.send('ราคาเท่าไร');
    await h.clock.advance(10_000);
    for (const [i, e] of [
      h.db.processedLineWebhookEvent.rows[0].event,
      second,
    ].entries())
      await h.clock.add(
        'process-line-event',
        { event: e },
        { jobId: `redelivery-${i}` },
      );
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.replies).toHaveLength(1);
    expect(h.db.lineConversation.rows[0].unreadCount).toBe(2);
  });

  it('does not join input of an open registration form', async () => {
    const h = harness();
    h.hooks.register = true;
    await h.send('สมชาย');
    await h.send('0812345678');
    await h.clock.advance(30_000);
    expect(h.turns.map((t) => t.text)).toEqual(['สมชาย', '0812345678']);
  });

  it('keeps a group-chat message on the old path', async () => {
    const h = harness();
    const e = h.event(
      { type: 'text', text: 'รถออกกี่โมง' },
      { source: { type: 'group', userId: 'U1', groupId: 'G1' } },
    );
    await h.push(e);
    await h.clock.advance(0);
    expect(h.turns).toHaveLength(1);
    expect(h.db.chatTurnMessage.rows).toHaveLength(0);
  });

  it.each([undefined, '0', 'abc', '-5'])(
    'is inert when TURN_BURST_QUIET_MS is %s',
    async (value) => {
      const h = harness({ TURN_BURST_QUIET_MS: value as string });
      const group = jest.spyOn(h.db.chatTurnMessage, 'findMany');
      await h.send('รถออกกี่โมง');
      await h.send('ราคาเท่าไร');
      expect(h.turns).toHaveLength(2);
      expect(group).not.toHaveBeenCalled();
      expect(h.db.chatTurnMessage.calls).toBe(0);
      expect(h.statuses()).toEqual(['COMPLETED', 'COMPLETED']);
      expect(await h.burst.group('event-1')).toBeNull();
    },
  );

  it('answers events still waiting when the feature is switched off', async () => {
    const h = harness();
    await h.send('รถออกกี่โมง');
    const off = harness({ TURN_BURST_QUIET_MS: '0' });
    // The delayed job itself, now on an instance with grouping off.
    await off.clock.add('process-line-event', h.clock.jobs[0].job.data);
    await off.clock.advance(0);
    expect(off.turns).toHaveLength(1);
    expect(off.statuses()).toEqual(['COMPLETED']);
  });

  it('raises the default worker rate only when on and not set', () => {
    const of = (values: Record<string, string>) =>
      chatEventsWorkerSettings({ get: (k: string) => values[k] } as never)
        .rateLimit.max;
    expect(of({})).toBe(12);
    expect(of({ TURN_BURST_QUIET_MS: '2000' })).toBe(40);
    expect(
      of({ TURN_BURST_QUIET_MS: '2000', LINE_EVENTS_RATE_LIMIT_MAX: '7' }),
    ).toBe(7);
  });
});
