/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
// Hand-made fakes: untyped and async to match what they stand in for.
import { Logger } from '@nestjs/common';
import { RetryableAiProviderException } from '../../../ai-provider/errors/ai-provider-error';
import { JobClock } from '../../../../test/helpers/job-clock';
import { memoryPrisma } from '../../../../test/helpers/memory-prisma';
import { RuleIntentService } from '../../chatbot/intent/rule-intent.service';
import { TurnBurstService } from '../../conversation/burst/turn-burst.service';
import { TurnStandaloneService } from '../../conversation/burst/turn-standalone.service';
import { MessageProcessorService } from '../../conversation/message/message-processor.service';
import { DecisionTurnRecorder } from '../../decision-log/decision-turn.recorder';
import { ChatEventsProcessor } from '../chat-events.processor';
import type { InboundMessage } from './channel-connector';
import { ChannelEventsProcessor } from './channel-events.processor';
import { ChannelInboundService } from './channel-inbound.service';
import { ChannelStoreAdapter } from './channel-store.adapter';

type Turn = { kind: string; text?: string; turnId: string };

function harness(quiet = '2000') {
  const values: Record<string, string> = { TURN_BURST_QUIET_MS: quiet };
  const config = { get: (key: string) => values[key] } as never;
  const db = memoryPrisma();
  const burst = new TurnBurstService(db as never, config);
  const turns: Turn[] = [];
  const sent: string[] = [];
  const hooks: {
    during?: (turn: Turn) => Promise<void>;
    fail?: () => Error | undefined;
    banned?: boolean;
    deliveryFailures?: number;
  } = {};
  const handle = async (kind: string, request: any) => {
    const turn = { ...request, kind } as Turn;
    turns.push(turn);
    await hooks.during?.(turn);
    const failure = hooks.fail?.();
    if (failure) throw failure;
    return { text: 'reply', source: 'AI', contextPolicy: 'INCLUDE' };
  };
  const processor = new MessageProcessorService(
    {
      handleTextMessage: (r: unknown) => handle('text', r),
      handleImageMessage: (r: unknown) => handle('image', r),
    } as never,
    { load: async () => [], clear: async () => undefined } as never,
    new DecisionTurnRecorder(),
    { isPaused: async () => false } as never,
  );
  const connector = { resolveCompany: async () => 'company-1' };
  const connectors = {
    find: () => connector,
    findEnabled: () => connector,
  };
  const sessions = { isMuted: async () => false, get: async () => undefined };
  const outbound = {
    deliver: async (id: string) => {
      const reply = db.channelMessage.rows.find((r) => r.id === id)!;
      if (hooks.deliveryFailures) {
        hooks.deliveryFailures--;
        throw new Error('platform said later');
      }
      sent.push(reply.replyToId);
      reply.status = 'SENT';
      return 'SENT';
    },
  };
  const appendTurn = jest.fn(async () => undefined);
  const store = new ChannelStoreAdapter(
    db as never,
    { appendTurn } as never,
    sessions as never,
    connectors as never,
    outbound as never,
    undefined,
    burst,
  );
  const images = { fetchAndKeep: jest.fn() };
  const inbound = new ChannelInboundService(
    db as never,
    processor,
    store,
    connectors as never,
    images as never,
    images as never,
    burst,
    new TurnStandaloneService(
      { byLabel: () => null } as never,
      new RuleIntentService(),
      sessions as never,
    ),
  );
  const consume = jest.fn(async () => ({ allowed: true }));
  const channels = new ChannelEventsProcessor(
    connectors as never,
    inbound,
    { consume } as never,
    {
      isBanned: async () => Boolean(hooks.banned),
      addStrike: async () => undefined,
    } as never,
    { check: async () => ({ spam: false }) } as never,
  );
  const clock: JobClock = new JobClock((job, token) =>
    worker.process(job, token),
  );
  const worker = new ChatEventsProcessor({} as never, channels, config);

  let sequence = 0;
  const send = async (message: Partial<InboundMessage>) => {
    const n = ++sequence;
    const data = {
      kind: 'FACEBOOK',
      message: {
        accountId: 'page',
        externalUserId: 'psid',
        externalMessageId: `mid-${n}`,
        text: '',
        sentAt: Date.now(),
        ...message,
      },
    };
    await clock.add('process-channel-event', data, { jobId: `mid-${n}` });
    await clock.advance(0);
    return data;
  };
  const inboundRows = () =>
    db.channelMessage.rows.filter((r) => r.sender === 'USER');
  const texts = () => turns.map((t) => [t.kind, t.text]);

  return {
    db,
    clock,
    turns,
    sent,
    hooks,
    consume,
    appendTurn,
    images,
    send,
    inboundRows,
    texts,
  };
}

describe('Facebook burst grouping', () => {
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

  it('answers 3 texts with one turn and settles the others', async () => {
    const h = harness();
    await h.send({ text: 'ค่าตั๋วไปขอนแก่นเท่าไร' });
    await h.clock.advance(500);
    await h.send({ text: 'มีรอบเช้าไหม' });
    await h.clock.advance(500);
    await h.send({ text: 'กระเป๋าได้กี่โล' });
    expect(h.inboundRows()).toHaveLength(3);
    await h.clock.advance(30_000);

    expect(h.texts()).toEqual([
      ['text', 'ค่าตั๋วไปขอนแก่นเท่าไร\nมีรอบเช้าไหม\nกระเป๋าได้กี่โล'],
    ]);
    const rows = h.inboundRows();
    expect(rows.map((r) => r.status)).toEqual([
      'NO_REPLY',
      'NO_REPLY',
      'ANSWERED',
    ]);
    expect(h.turns[0].turnId).toBe(`fb:${rows[2].id}`);
    expect(h.sent).toEqual([rows[2].id]);
    expect(h.db.channelConversation.rows[0].unreadCount).toBe(3);
    expect(h.consume).toHaveBeenCalledTimes(6);
    expect(h.clock.pending).toBe(0);
  });

  it('runs the photos and the text of one message in order', async () => {
    const h = harness();
    await h.send({
      text: 'ตั๋วใบนี้ใช้ได้ไหม',
      images: [{ url: 'a' }, { url: 'b' }],
    });
    // Stored at once, photos included.
    expect(h.inboundRows()).toHaveLength(3);
    await h.clock.advance(30_000);
    expect(h.texts()).toEqual([
      ['image', undefined],
      ['image', undefined],
      ['text', 'ตั๋วใบนี้ใช้ได้ไหม'],
    ]);
    expect(h.inboundRows().map((r) => r.status)).toEqual([
      'ANSWERED',
      'ANSWERED',
      'ANSWERED',
    ]);
    // Once per photo and reply, however often the job polled.
    expect(h.images.fetchAndKeep).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(3);
    expect(h.appendTurn).toHaveBeenCalledTimes(3);
    expect(h.clock.pending).toBe(0);
  });

  it('gives a text sent during a turn a second turn', async () => {
    const h = harness();
    h.hooks.during = async () => {
      if (h.turns.length > 1) return;
      await h.send({ text: 'ห้องน้ำอยู่ตรงไหน' });
      await h.clock.advance(10_000);
      expect(h.turns).toHaveLength(1);
    };
    await h.send({ text: 'รถออกกี่โมง' });
    await h.clock.advance(30_000);
    expect(h.turns.map((t) => t.text)).toEqual([
      'รถออกกี่โมง',
      'ห้องน้ำอยู่ตรงไหน',
    ]);
    expect(h.sent).toHaveLength(2);
    expect(h.clock.pending).toBe(0);
  });

  it('retries a failed turn with the same members', async () => {
    const h = harness();
    let failures = 1;
    h.hooks.fail = () =>
      failures-- > 0 ? new RetryableAiProviderException() : undefined;
    await h.send({ text: 'รถออกกี่โมง' });
    await h.send({ text: 'ราคาเท่าไร' });
    await h.clock.advance(3_000);
    expect((h.clock.jobs.find((e) => e.error)?.error as Error).name).toBe(
      'RetryableAiProviderException',
    );
    // The queue's backoff, which the clock does not model: run the job again.
    for (const entry of h.clock.jobs)
      if (entry.error) {
        entry.done = false;
        (entry.job as any).attemptsMade = 1;
      }
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(2);
    expect(h.turns[1]).toEqual(h.turns[0]);
    expect(h.sent).toHaveLength(1);
  });

  it('does nothing for a redelivery after the answer', async () => {
    const h = harness();
    const first = await h.send({ text: 'รถออกกี่โมง' });
    const second = await h.send({ text: 'ราคาเท่าไร' });
    await h.clock.advance(30_000);
    for (const [i, data] of [first, second].entries())
      await h.clock.add(
        'process-channel-event',
        { kind: data.kind, message: data.message },
        { jobId: `again-${i}` },
      );
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.sent).toHaveLength(1);
    expect(h.db.channelConversation.rows[0].unreadCount).toBe(2);
  });

  it('keeps a sticker silent and on its own', async () => {
    const h = harness();
    await h.send({ text: 'รถออกกี่โมง' });
    await h.send({ sticker: { url: 's' } });
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.inboundRows().map((r) => r.status)).toEqual([
      'ANSWERED',
      'NO_REPLY',
    ]);
  });

  it('waits and asks again when the burst table fails', async () => {
    const h = harness();
    jest
      .spyOn(h.db.chatTurnMessage, 'findUnique')
      .mockRejectedValueOnce(new Error('connection reset'));
    await h.send({ text: 'รถออกกี่โมง' });
    expect(h.clock.jobs[0].error).toBeUndefined();
    expect(h.clock.pending).toBe(1);
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.sent).toHaveLength(1);
  });

  it('resends a reply whose delivery failed, with no second turn', async () => {
    const h = harness();
    h.hooks.deliveryFailures = 1;
    await h.send({ text: 'รถออกกี่โมง' });
    await h.clock.advance(5_000);
    for (const entry of h.clock.jobs)
      if (entry.error) {
        entry.done = false;
        (entry.job as any).attemptsMade = 1;
      }
    await h.clock.advance(30_000);
    expect(h.turns).toHaveLength(1);
    expect(h.sent).toHaveLength(1);
  });

  it('is inert when off: no burst rows, one turn per message', async () => {
    const h = harness('0');
    await h.send({ text: 'รถออกกี่โมง' });
    await h.send({ text: 'ราคาเท่าไร' });
    expect(h.turns).toHaveLength(2);
    expect(h.db.chatTurnMessage.calls).toBe(0);
    expect((h.clock.jobs[0].job.data as any).ingested).toBeUndefined();
  });
});
