import { Logger } from '@nestjs/common';
import { AiChatService } from '../answer.service';
import { ChatbotService } from '../../chatbot.service';
import { ReplyTemplateService } from '../../../../shared/templates/answer-template.service';
import { TurnMetaStore } from '../../state/turn-meta.store';
import { fakeRedis } from '../../audit/core-chat.harness';
import { decideFallbackSpeech } from '../../intent/utils/phatic-policy';
import { InsufficientCreditException } from '../../../usage/credit-point/insufficient-credit.exception';
import { PendingAiUsageError } from '../../../usage/billing/pending-ai-usage.error';
import type { AiGenerateRequest } from '../../../../ai-provider/types/ai-provider.types';
import type { RouteDecision } from '../../../../shared/contracts/chat.types';

const NOW = 1_800_000_000_000;
const QUESTION = 'เด็ก 3 ขวบต้องซื้อตั๋วไหม';
const REPLY = 'เรื่องตั๋วของน้อง 3 ขวบ ขอให้เจ้าหน้าที่ยืนยันให้นะคะ';
const draft = (over: Record<string, unknown> = {}) => ({
  reply: REPLY,
  topic: 'ตั๋วเด็ก',
  adminSummary: 'ลูกค้าถามว่าเด็ก 3 ขวบต้องซื้อตั๋วไหม',
  sameAsBefore: false,
  ...over,
});
const grounded = (handoff?: unknown) =>
  JSON.stringify({
    askedAbout: 'ตั๋วเด็ก',
    directlyAnswered: false,
    decision: 'INSUFFICIENT_CONTEXT',
    answer: '',
    evidenceIds: [],
    unanswered: [],
    ...(handoff ? { handoff } : {}),
  });

const item = {
  source: 'ANSWER_PATTERN',
  id: 'a1',
  title: 'ตั๋ว',
  answer: 'ซื้อตั๋วได้ที่สถานี',
  content: '',
};
const knowledge = (items: unknown[] = [item]) =>
  ({
    action: 'ANSWER_KNOWLEDGE',
    intent: 'ANSWER_KNOWLEDGE',
    source: 'EMBEDDING',
    confidence: 1,
    retrieval: { route: 'RAG', items, selectedItems: items },
  }) as unknown as RouteDecision;
const route = (over: Record<string, unknown>) =>
  ({
    intent: 'CONTACT_ADMIN',
    source: 'RULE',
    confidence: 1,
    ...over,
  }) as unknown as RouteDecision;
const anchor = route({ action: 'CONTACT_ADMIN', handoffAnchor: true });
const businessFallback = route({
  action: 'CONTACT_ADMIN',
  businessFallback: true,
});
const typed = route({ action: 'CONTACT_ADMIN' });
const thanksRoute = route({
  action: 'SMALL_TALK_REPLY',
  smallTalk: { reply: 'SILENT' },
});

function build(
  options: {
    flag?: string;
    outputs?: (string | Error)[];
    admin?: 'REQUESTED' | 'ALREADY_WAITING' | 'NO_ROOM';
    decision?: RouteDecision;
    history?: { recent: (params: never) => Promise<unknown[]> };
    redis?: ReturnType<typeof fakeRedis>;
  } = {},
) {
  const env: Record<string, string> = {
    FALLBACK_CONTEXTUAL: options.flag ?? 'on',
  };
  const config = { get: (key: string) => env[key] } as never;
  const outputs = [...(options.outputs ?? [])];
  const requests: AiGenerateRequest[] = [];
  const generate = jest.fn((request: AiGenerateRequest) => {
    requests.push(request);
    const next = outputs.shift() ?? new Error('unscripted call');
    return next instanceof Error
      ? Promise.reject(next)
      : Promise.resolve({ text: next });
  });
  const aiChat = new AiChatService(
    { aiSetting: { findFirst: () => Promise.resolve(null) } } as never,
    {} as never,
    { tryConsume: () => Promise.resolve(true) } as never,
    { generate } as never,
    config,
  );
  const sessions = {
    isMuted: jest.fn(() => Promise.resolve(false)),
    get: jest.fn(() => Promise.resolve(undefined)),
    requestAdmin: jest.fn(() =>
      Promise.resolve(options.admin ?? 'ALREADY_WAITING'),
    ),
    clear: jest.fn(),
    set: jest.fn(),
  };
  const redis = options.redis ?? fakeRedis();
  const turnMeta = new TurnMetaStore(redis as never, config);
  const router = {
    resolve: jest.fn(() => Promise.resolve(options.decision ?? knowledge())),
  };
  const chatbot = new ChatbotService(
    router as never,
    sessions as never,
    {} as never,
    new ReplyTemplateService(),
    aiChat,
    {} as never,
    { labels: () => [] } as never,
    config,
    undefined,
    turnMeta,
    options.history as never,
  );
  const send = (over: Record<string, unknown> = {}) =>
    chatbot.handleTextMessage({
      userId: 'U1',
      conversationId: 'room',
      turnId: 'evt-1',
      text: QUESTION,
      handoffPending: true,
      ...over,
    });
  const ask = (text = QUESTION, handoffPending = true) =>
    chatbot.handleTextMessage({
      userId: 'U1',
      conversationId: 'room',
      turnId: 'evt-1',
      text,
      handoffPending,
    });
  const seed = (fields: Record<string, string | number>) =>
    redis.hashes.set(
      'chat:turnmeta:room',
      Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, String(v)]),
      ),
    );
  return {
    redis,
    send,
    ask,
    seed,
    sessions,
    generate,
    requests,
    turnMeta,
    router,
  };
}

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation();
  jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  jest.spyOn(Logger.prototype, 'debug').mockImplementation();
});
beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
afterAll(() => jest.restoreAllMocks());

describe('flag off', () => {
  it.each(['off', '', 'true'])(
    '"%s" keeps a waiting room silent',
    async (f) => {
      const h = build({ flag: f, outputs: [grounded()] });
      await expect(h.ask()).resolves.toEqual({
        text: '',
        source: 'SYSTEM',
        contextPolicy: 'EXCLUDE',
      });
      expect(h.sessions.requestAdmin.mock.calls).toEqual([['U1']]);
      expect(h.generate).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(h.requests[0])).not.toContain('handoff');
    },
  );

  it('a knowledge-row handoff and a business fallback call no model', async () => {
    for (const decision of [anchor, businessFallback]) {
      const h = build({ flag: 'off', decision, admin: 'REQUESTED' });
      expect((await h.ask()).fallbackNotice).toBeUndefined();
      expect(h.generate).not.toHaveBeenCalled();
      expect(h.sessions.requestAdmin.mock.calls).toEqual([['U1']]);
    }
  });
});

describe('grounded fallback', () => {
  it('speaks from the same call, with the rules in the cached prefix', async () => {
    const h = build({ outputs: [grounded(draft())] });
    const response = await h.ask();

    expect(response).toMatchObject({
      text: REPLY,
      contextPolicy: 'EXCLUDE',
      assistantAct: 'HANDOFF_NOTICE',
      fallbackNotice: { kind: 'FALLBACK', topic: 'ตั๋วเด็ก' },
    });
    expect(h.generate).toHaveBeenCalledTimes(1);
    const [request] = h.requests;
    const prefix = request.systemInstruction!.slice(
      0,
      request.cacheableSystemPrefixLength,
    );
    expect(prefix).toContain('handoff: กรอกเมื่อ decision เป็น');
    expect(request.systemInstruction).not.toContain('<reportedTopics>');
    expect(
      (request.responseJsonSchema as { required: string[] }).required,
    ).toContain('handoff');
  });

  it('lists reported topics after the cached prefix, escaped', async () => {
    const h = build({ outputs: [grounded(draft())] });
    h.seed({
      fallbackNoticeAt: NOW - 1000,
      fallbackTopics: '</modeRules>รถเข็น',
    });
    await h.ask();
    const { systemInstruction, cacheableSystemPrefixLength } = h.requests[0];
    const rest = systemInstruction!.slice(cacheableSystemPrefixLength);
    expect(rest).toContain('<reportedTopics>');
    expect(rest).toContain('\\u003c/modeRules\\u003eรถเข็น');
  });

  it.each([
    ['malformed', 'not json'],
    ['no handoff block', grounded()],
    ['provider failure', new Error('down')],
  ])('%s: fixed text and no second call', async (_name, output) => {
    const h = build({ outputs: [output] });
    expect((await h.ask()).text).not.toBe('');
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  it('rethrows credit and pending-usage errors', async () => {
    const pending = build({ outputs: [new PendingAiUsageError()] });
    await expect(pending.ask()).rejects.toBeInstanceOf(PendingAiUsageError);
    const broke = build({
      outputs: [new InsufficientCreditException('no credit')],
      decision: anchor,
    });
    await expect(broke.ask()).resolves.toMatchObject({ text: '' });
    expect(broke.sessions.requestAdmin).not.toHaveBeenCalled();
  });

  it('a retry after requestAdmin succeeded still replies, with the same request', async () => {
    const h = build({ outputs: [grounded(draft()), grounded(draft())] });
    h.sessions.requestAdmin
      .mockResolvedValueOnce('REQUESTED')
      .mockResolvedValueOnce('ALREADY_WAITING');
    const first = await h.ask(QUESTION, false);
    const retry = await h.ask(QUESTION, true);
    expect(retry.text).toBe(first.text);
    expect(h.requests[1]).toEqual(h.requests[0]);
  });
});

describe('separate call', () => {
  it.each([
    ['contact.admin row', anchor],
    ['business fallback', businessFallback],
    ['no usable evidence', knowledge([])],
  ])('%s: exactly one call', async (_name, decision) => {
    const h = build({ decision, outputs: [JSON.stringify(draft())] });
    expect((await h.ask()).text).toBe(REPLY);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(h.requests[0].systemInstruction).not.toContain('waitingForStaff');
  });

  it('a typed or tapped request costs no call and adds no context', async () => {
    const h = build({ decision: typed });
    const response = await h.ask('ขอคุยกับแอดมิน');
    expect(response.contextPolicy).toBe('CLEAR');
    expect(response.text).toBe(new ReplyTemplateService().contactAdmin());
    expect(h.generate).not.toHaveBeenCalled();
    expect(h.sessions.requestAdmin.mock.calls).toEqual([['U1']]);
  });

  it('falls back to the fixed text when the call fails', async () => {
    const h = build({
      decision: anchor,
      admin: 'REQUESTED',
      outputs: [new Error('down')],
    });
    expect((await h.ask()).text).toBe(
      new ReplyTemplateService().contactAdmin(),
    );
  });
});

describe('requestAdmin outcomes', () => {
  it.each(['REQUESTED', 'ALREADY_WAITING'] as const)(
    '%s speaks and passes the question',
    async (admin) => {
      const h = build({ admin, outputs: [grounded(draft())] });
      expect((await h.ask()).text).toBe(REPLY);
      expect(h.sessions.requestAdmin).toHaveBeenCalledWith('U1', {
        eventId: 'evt-1',
        question: QUESTION,
        summary: draft().adminSummary,
      });
    },
  );

  it('NO_ROOM promises nothing', async () => {
    const h = build({ admin: 'NO_ROOM', outputs: [grounded(draft())] });
    const response = await h.ask();
    expect(response.text).not.toMatch(/เจ้าหน้าที่|แอดมิน|แจ้ง/);
    expect(response.assistantAct).toBe('FALLBACK');
    expect(response.fallbackNotice).toBeUndefined();
  });
});

describe('speak or stay silent', () => {
  const meta = { fallbackNoticeAt: NOW - 1000 };

  it.each([
    ['same subject', { meta, sameAsBefore: true }, 'REPEAT_ACK'],
    [
      'same subject again',
      { meta: { ...meta, repeatNoticeAt: NOW - 500 }, sameAsBefore: true },
      'SILENT_REPEAT',
    ],
    [
      'same subject after the cooldown',
      { meta: { fallbackNoticeAt: NOW - 901_000 }, sameAsBefore: true },
      'CONTEXTUAL',
    ],
    ['new subject', { meta }, 'CONTEXTUAL'],
  ])('%s', (_name, input, expected) => {
    expect(decideFallbackSpeech({ now: NOW, ...input })).toBe(expected);
  });

  it('admin talking: no call and no notification', async () => {
    const h = build({ decision: anchor });
    h.seed({ lastAdminAt: NOW - 1000 });
    expect((await h.ask()).text).toBe('');
    expect(h.generate).not.toHaveBeenCalled();
    expect(h.sessions.requestAdmin).not.toHaveBeenCalled();
  });

  it('muted while the model was writing: silent', async () => {
    const h = build({ outputs: [grounded(draft())] });
    h.sessions.isMuted.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await h.ask()).text).toBe('');
    expect(h.sessions.requestAdmin).not.toHaveBeenCalled();
  });

  it('same subject: one note, then silence, always listed as a repeat', async () => {
    const same = grounded(
      draft({ sameAsBefore: true, reply: 'แจ้งเรื่องตั๋วเด็กไว้แล้วค่ะ' }),
    );
    const h = build({ outputs: [same, same] });
    h.seed({ fallbackNoticeAt: NOW - 1000, fallbackTopics: 'ตั๋วเด็ก' });

    const first = await h.ask();
    expect(first.fallbackNotice).toEqual({ kind: 'REPEAT' });
    await h.turnMeta.markFallbackNotice('room', first.fallbackNotice!);
    expect((await h.ask()).text).toBe('');
    const listed: unknown = expect.objectContaining({ question: QUESTION });
    expect(h.sessions.requestAdmin.mock.calls).toEqual([
      ['U1', listed],
      ['U1', listed],
    ]);
  });

  it('never sends the same fixed text twice in a row', async () => {
    const h = build({ outputs: ['x', 'x', 'x'] });
    const texts: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const response = await h.ask();
      texts.push(response.text);
      if (response.fallbackNotice)
        await h.turnMeta.markFallbackNotice('room', response.fallbackNotice);
    }
    expect(texts[0]).not.toBe('');
    expect(texts.slice(1)).toEqual(['', '']);
  });

  it('says the same fixed text again once an admin has answered', async () => {
    const h = build({ outputs: ['x', 'x'] });
    const { text } = await h.ask();
    h.seed({
      fallbackNoticeAt: NOW - 3000,
      fallbackReply: text,
      lastAdminAt: NOW - 2000,
      lastActAt: NOW - 1000,
    });
    expect((await h.ask()).text).toBe(text);
  });

  it('thanks while waiting: one fixed reply, then silence', async () => {
    const h = build({ decision: thanksRoute });
    const first = await h.ask('ขอบคุณค่ะ');
    expect(first.fallbackNotice).toEqual({ kind: 'THANKS' });
    await h.turnMeta.markFallbackNotice('room', first.fallbackNotice!);
    expect((await h.ask('ขอบคุณค่ะ')).text).toBe('');
    expect(h.generate).not.toHaveBeenCalled();
  });

  it('thanks stays silent in an open room, off, or for another phrase', async () => {
    const h = build({ decision: thanksRoute });
    expect((await h.ask('ขอบคุณค่ะ', false)).text).toBe('');
    expect((await h.ask('ครับ')).text).toBe('');
    const off = build({ flag: 'off', decision: thanksRoute });
    expect((await off.ask('ขอบคุณค่ะ')).text).toBe('');
  });

  it('an admin reply or a context reset settles the reported topics', async () => {
    const h = build();
    h.seed({
      fallbackNoticeAt: NOW - 2000,
      fallbackTopics: 'เก่า',
      lastAdminAt: NOW - 1000,
    });
    await h.turnMeta.markFallbackNotice('room', {
      kind: 'FALLBACK',
      text: 'x',
      topic: 'ใหม่',
    });
    expect((await h.turnMeta.load('room')).fallbackTopics).toEqual(['ใหม่']);
  });
});

describe('reply checks', () => {
  it('a rejected reply is replaced by the fixed text naming the topic', async () => {
    const h = build({
      outputs: [grounded(draft({ reply: 'ราคา 200 บาทค่ะ' }))],
    });
    const { text } = await h.ask();
    expect(text).toContain('เรื่องตั๋วเด็ก');
    expect(text).not.toContain('200');
  });
});

/** A redacted customer line and a bot line, as the stored history gives them. */
const line = (speaker: 'customer' | 'bot', text: string, at = 1) => ({
  speaker,
  text,
  at,
});
const said = (role: 'user' | 'assistant', text: string) => ({
  role,
  text,
  source: role === 'user' ? 'USER' : 'AI',
  createdAt: 1,
});
const ageReply = 'เรื่องน้อง 3 ขวบ ขอให้เจ้าหน้าที่ยืนยันให้นะคะ';
const followUp = 'แล้วต้องซื้อตั๋วไหม';

describe('the reply is judged against what the model read', () => {
  const earlier = said('user', 'ลูก 3 ขวบไปด้วย');

  it.each([
    ['the Redis context', { recentMessages: [earlier] }, knowledge()],
    [
      "the rewrite's history",
      {},
      { ...knowledge(), contextMessages: [earlier] } as RouteDecision,
    ],
  ])('grounded call: %s', async (_name, over, decision) => {
    const h = build({
      decision,
      outputs: [grounded(draft({ reply: ageReply }))],
    });
    expect((await h.send({ text: followUp, ...over })).text).toBe(ageReply);
  });

  it('separate call: the stored history counts too', async () => {
    const history = {
      recent: () =>
        Promise.resolve([line('customer', 'ลูก 3 ขวบไปด้วย')] as unknown[]),
    };
    const h = build({
      decision: anchor,
      history,
      outputs: [JSON.stringify(draft({ reply: ageReply }))],
    });
    expect((await h.send({ text: followUp })).text).toBe(ageReply);
  });

  it('allows numbers of reported topics', async () => {
    const h = build({ outputs: [grounded(draft({ reply: ageReply }))] });
    h.seed({
      fallbackNoticeAt: NOW - 1000,
      fallbackTopics: 'ตั๋วเด็ก 3 ขวบ',
    });
    expect((await h.send({ text: followUp })).text).toBe(ageReply);
  });

  it('does not count digits of a redacted phone number as typed', async () => {
    const reply = 'เรื่องเลข 5678 แจ้งให้แล้วค่ะ';
    const h = build({ outputs: [grounded(draft({ reply }))] });
    const response = await h.send({ text: 'เบอร์ 081-234-5678 ใช่ไหม' });
    expect(response.text).not.toBe(reply);
  });
});

describe('history after a context reset', () => {
  const rows = [
    line('customer', 'เรื่องเก่า', 100),
    line('customer', 'ใหม่', 300),
  ];
  const history = () => {
    const recent = jest.fn(({ since }: { since?: number }) =>
      Promise.resolve(rows.filter((row) => row.at > (since ?? 0))),
    );
    return { recent };
  };
  const outputs = () => [JSON.stringify(draft()), JSON.stringify(draft())];

  it('leaves the closed topic out', async () => {
    const store = history();
    const h = build({ decision: anchor, history: store, outputs: outputs() });
    h.seed({ contextResetAt: 200 });
    await h.send();
    expect(store.recent).toHaveBeenCalledWith(
      expect.objectContaining({ since: 200 }),
    );
    expect(JSON.stringify(h.requests[0])).not.toContain('เรื่องเก่า');
  });
});

describe('preview', () => {
  it.each([
    ['grounded', knowledge(), grounded(draft())],
    ['knowledge row', anchor, JSON.stringify(draft())],
  ])(
    '%s: shows the reply and never reaches staff',
    async (_n, decision, out) => {
      const h = build({ decision, admin: 'NO_ROOM', outputs: [out] });
      const response = await h.send({
        preview: true,
        conversationId: undefined,
      });
      expect(response.text).toBe(REPLY);
      expect(h.sessions.requestAdmin).not.toHaveBeenCalled();
    },
  );
});

describe('clarify handoff', () => {
  it('is recorded, so the next fallback is written as an addition', async () => {
    const clarify = route({ action: 'CLARIFY' });
    const h = build({
      decision: clarify,
      admin: 'REQUESTED',
      outputs: [
        JSON.stringify({
          reply: 'ขอให้เจ้าหน้าที่ตรวจสอบให้นะคะ',
          asksCustomer: false,
          needsStaff: true,
        }),
        grounded(draft()),
      ],
    });
    const first = await h.send({ text: 'อันนี้ได้ไหม' });
    expect(first.fallbackNotice).toMatchObject({ kind: 'FALLBACK' });
    await h.turnMeta.markFallbackNotice('room', first.fallbackNotice!);

    h.router.resolve.mockResolvedValue(knowledge());
    await h.send({ turnId: 'evt-2' });
    expect(h.requests[1].systemInstruction).toContain('อันนี้ได้ไหม');
    expect(h.requests[1].systemInstruction).toContain('<reportedTopics>');
  });
});
