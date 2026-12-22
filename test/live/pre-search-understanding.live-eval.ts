/**
 * Live check of the pre-search understanding prompt (plan: docs/setup-anwser-before.md §7.2).
 * Synthetic Thai chats against the real model through the real OpenRouter
 * adapter; no database. It spends real money (about 40 small calls per run of
 * three), so it only runs when asked for: needs OPEN_ROUTER_KEY, e.g.
 *
 *   node --env-file=.env node_modules/jest/bin/jest.js \
 *     --config test/jest-live.json test/live/pre-search-understanding
 *
 * Env: LIVE_MODEL (default anthropic/claude-haiku-5.5), LIVE_RUNS (default 3).
 * Pass: soft cases need >= 90% of runs, strict cases (a topic switch, a
 * self-contained question, a bot question) need every run; finish=length 0.
 * The same prompt, rerun after any change to it or to the model.
 */
import { ConfigService } from '@nestjs/config';
import { AiIntentClassifierService } from '../../src/modules/chatbot/intent/ai-intent-classifier.service';
import { OpenRouterProvider } from '../../src/ai-provider/providers/openrouter-ai.provider';
import type { AiGenerateRequest } from '../../src/ai-provider/types/ai-provider.types';
import type { ChatContextMessage } from '../../src/shared/contracts/chat.types';

const MODEL = process.env.LIVE_MODEL ?? 'anthropic/claude-haiku-5.5';
const RUNS = Number(process.env.LIVE_RUNS ?? 3);
const provider = new OpenRouterProvider(
  new ConfigService({ OPEN_ROUTER_KEY: process.env.OPEN_ROUTER_KEY }),
);
let finishLength = 0;
let calls = 0;
let totalMs = 0;
const latencies: number[] = [];

const users = {
  generate: async (request: AiGenerateRequest) => {
    const started = Date.now();
    const response = await provider.generate({ ...request, model: MODEL });
    const ms = Date.now() - started;
    calls += 1;
    totalMs += ms;
    latencies.push(ms);
    if (response.finishReason === 'length') finishLength += 1;
    return response;
  },
};
const classifier = new AiIntentClassifierService(
  { tryConsume: () => Promise.resolve(true) } as never,
  users as never,
);

const u = (text: string, i: number): ChatContextMessage => ({
  role: 'user',
  text,
  source: 'USER',
  createdAt: i,
});
const b = (text: string, i: number): ChatContextMessage => ({
  role: 'assistant',
  text,
  source: 'AI',
  createdAt: i,
});

type Case = {
  id: string;
  history: ChatContextMessage[];
  input: string;
  check: (r: {
    classification: string;
    q: string;
    ambiguous: boolean;
  }) => string | null;
  strict: boolean;
};
const has =
  (...needles: string[]) =>
  (r: { q: string }) =>
    needles.every((n) => r.q.includes(n))
      ? null
      : `missing ${needles.filter((n) => !r.q.includes(n)).join(',')} in "${r.q}"`;
const hasNo =
  (...needles: string[]) =>
  (r: { q: string }) =>
    needles.some((n) => r.q.includes(n))
      ? `unexpected ${needles.join('|')} in "${r.q}"`
      : null;
const same = (input: string) => (r: { q: string }) =>
  r.q.replace(/\s/g, '') === input.replace(/\s/g, '')
    ? null
    : `changed: "${r.q}"`;

const phuket = [
  u('รถไปภูเก็ตมีรอบไหนบ้าง', 1),
  b('รอบเช้า 08.00 รอบเย็น 19.00 ค่ะ', 2),
];
const twoPlaces = [u('ภูเก็ตกับกระบี่ มีรถไหม', 1), b('มีทั้งสองที่ค่ะ', 2)];

const cases: Case[] = [
  {
    id: 'P1',
    history: phuket,
    input: 'ราคา',
    check: (r) => has('ภูเก็ต')(r),
    strict: false,
  },
  {
    id: 'P2',
    history: [
      u('สอบถามรอบเช้ากรุงเทพไปบุรีรัมย์ค่ะ', 1),
      b('ออก 08.00 น. ค่ะ', 2),
    ],
    input: 'ขึ้นรถตรงไหนอะ',
    check: has('บุรีรัมย์'),
    strict: false,
  },
  {
    id: 'P3',
    history: [u('รถไปบุณฑริกกับโขงเจียมมีไหม', 1), b('มีทั้งสองเส้นทางค่ะ', 2)],
    input: 'ที่ไหนรถออกก่อนกัน',
    check: has('บุณฑริก', 'โขงเจียม'),
    strict: false,
  },
  {
    id: 'P4',
    history: [u('สะหวันนะเขตไปมุกดาหารกี่โมง', 1), b('รอบ 10.30 ค่ะ', 2)],
    input: 'จากมุกเข้ากรุงเทพต่อกี่โมง',
    check: has('มุกดาหาร'),
    strict: false,
  },
  {
    id: 'P5',
    history: [
      u('จะไปหลวงพระบางต้องนั่งผ่านเลยไหมคะ', 1),
      b('ต้องต่อรถที่เลยค่ะ', 2),
    ],
    input: 'ต้องไปเลยก่อนใช่ไหม จากกรุงเทพกี่โมง',
    check: (r) =>
      has('เลย', 'กรุงเทพ')(r) ??
      (/\d/.test(r.q) ? `answer-like digits in "${r.q}"` : null),
    strict: false,
  },
  {
    id: 'P6',
    history: phuket,
    input: 'call center เบอร์อะไร',
    check: (r) => same('call center เบอร์อะไร')(r) ?? hasNo('ภูเก็ต')(r),
    strict: true,
  },
  {
    id: 'P7',
    history: phuket,
    input: 'เลื่อนตั๋วต้องทำก่อนกี่ชั่วโมง',
    check: hasNo('ภูเก็ต'),
    strict: true,
  },
  {
    id: 'P8',
    history: phuket,
    input: 'สอบถามรอบรถจากสุรินทร์เข้ากรุงเทพค่ะ',
    check: (r) =>
      same('สอบถามรอบรถจากสุรินทร์เข้ากรุงเทพค่ะ')(r) ?? hasNo('ภูเก็ต')(r),
    strict: true,
  },
  {
    id: 'P9',
    history: twoPlaces,
    input: 'อันนั้นออกกี่โมง',
    check: (r) => (r.ambiguous ? null : 'not flagged ambiguous'),
    strict: false,
  },
  {
    id: 'P10',
    history: twoPlaces,
    input: 'ราคาเท่าไหร่',
    check: (r) =>
      has('ภูเก็ต', 'กระบี่')(r) ?? (r.ambiguous ? 'flagged ambiguous' : null),
    strict: false,
  },
  {
    id: 'P11',
    history: phuket,
    input: 'คุณเป็นบอทไหม',
    check: (r) =>
      r.classification === 'GENERAL' ? null : `classified ${r.classification}`,
    strict: true,
  },
  {
    id: 'P12',
    history: [
      u('รถไปภูเก็ตมีไหม', 1),
      b('ขออภัยค่ะ เดี๋ยวแอดมินมาดูแลให้นะคะ', 2),
    ],
    input: 'แล้วราคาล่ะ',
    check: has('ภูเก็ต'),
    strict: false,
  },
  {
    id: 'P13',
    history: [
      u('จองตั๋วทางไหนได้บ้าง', 1),
      b('จองผ่านเบอร์ Call Center 1490 ได้เลยค่ะ', 2),
    ],
    input: 'เบอร์นี้จองตั๋วได้ไหม',
    check: (r) =>
      r.q.includes('1490') || /call center/i.test(r.q)
        ? null
        : `no number/center in "${r.q}"`,
    strict: false,
  },
];

describe('pre-search understanding (live)', () => {
  const live = process.env.OPEN_ROUTER_KEY ? it : it.skip;
  live(
    'understands every follow-up case',
    async () => {
      let failedStrict = 0;
      let failedSoft = 0;
      for (const c of cases) {
        let pass = 0;
        const notes: string[] = [];
        for (let i = 0; i < RUNS; i += 1) {
          const res = await classifier.understandBeforeSearch(c.input, {
            userId: 'live',
            turnId: `${c.id}-${i}`,
            recentMessages: c.history,
          });
          if (res.status !== 'OK') {
            notes.push(`FAILED:${res.reason}`);
            continue;
          }
          const { classification, standaloneQuery, ambiguousReference } =
            res.understanding;
          const problem = c.check({
            classification,
            q: standaloneQuery,
            ambiguous: ambiguousReference,
          });
          if (problem === null) pass += 1;
          else notes.push(problem);
        }
        const ok = c.strict ? pass === RUNS : pass >= Math.ceil(RUNS * 0.9);
        if (!ok) {
          if (c.strict) failedStrict += 1;
          else failedSoft += 1;
        }
        console.log(
          `${ok ? 'PASS' : 'FAIL'} ${c.id} ${pass}/${RUNS}${notes.length ? '  ' + [...new Set(notes)].join(' | ') : ''}`,
        );
      }
      latencies.sort((x, y) => x - y);
      const p = (q: number) =>
        latencies[
          Math.min(latencies.length - 1, Math.floor(q * latencies.length))
        ];
      console.log(
        `model=${MODEL} calls=${calls} finish=length:${finishLength} avgMs=${Math.round(totalMs / Math.max(1, calls))} p50=${p(0.5)} p95=${p(0.95)} failedStrict=${failedStrict} failedSoft=${failedSoft}`,
      );
      expect(finishLength).toBe(0);
      expect(failedStrict + failedSoft).toBe(0);
    },
    900_000,
  );
});
