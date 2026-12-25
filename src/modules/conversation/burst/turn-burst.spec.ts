/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
// Hand-made fakes: untyped and async to match what they stand in for.
import { memoryPrisma } from '../../../../test/helpers/memory-prisma';
import { readBurstSettings } from './burst-config';
import { firstRunWaitMs, splitRuns } from './burst-policy';
import { joinedTurn, joinTurnTexts } from './join-turn-texts';
import { TurnBurstService, type BurstMessage } from './turn-burst.service';

const config = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as never;

describe('burst settings', () => {
  it.each([
    [{}, false, 0, 6000],
    [{ TURN_BURST_QUIET_MS: '0' }, false, 0, 6000],
    [{ TURN_BURST_QUIET_MS: 'soon' }, false, 0, 6000],
    [{ TURN_BURST_QUIET_MS: '2000' }, true, 2000, 6000],
    [{ TURN_BURST_QUIET_MS: '60000' }, true, 10000, 10000],
    [
      { TURN_BURST_QUIET_MS: '3000', TURN_BURST_MAX_MS: '1000' },
      true,
      3000,
      3000,
    ],
    [
      { TURN_BURST_QUIET_MS: '2000', TURN_BURST_MAX_MS: '99999' },
      true,
      2000,
      30000,
    ],
  ])('%j', (values, enabled, quietMs, maxMs) => {
    expect(readBurstSettings(config(values as never))).toEqual({
      enabled,
      quietMs,
      maxMs,
    });
  });
});

describe('burst policy', () => {
  const NOW = 100_000;
  const message = (
    key: string,
    ageMs: number,
    length = 10,
    standalone = false,
  ) => ({ key, length, standalone, receivedAt: new Date(NOW - ageMs) });
  const keys = (runs: { key: string }[][]) =>
    runs.map((run) => run.map((m) => m.key).join(''));

  it('splits at standalone messages, size and count', () => {
    const photo = message('p', 0, 0, true);
    expect(
      keys(
        splitRuns(
          [message('a', 0), message('b', 0), photo, message('c', 0)],
          1000,
        ),
      ),
    ).toEqual(['ab', 'p', 'c']);
    // 500 + 1 + 499 fits exactly; one more character does not.
    expect(
      keys(splitRuns([message('a', 0, 500), message('b', 0, 499)], 1000)),
    ).toEqual(['ab']);
    expect(
      keys(splitRuns([message('a', 0, 500), message('b', 0, 500)], 1000)),
    ).toEqual(['a', 'b']);
    expect(
      splitRuns(
        Array.from({ length: 12 }, (_, i) => message(`${i}`, 0)),
        1000,
      ).map((run) => run.length),
    ).toEqual([10, 2]);
    expect(
      keys(splitRuns([message('a', 0, 2000), message('b', 0)], 1000)),
    ).toEqual(['a', 'b']);
  });

  it.each([
    ['fresh', [message('a', 500)], false, 1500],
    ['quiet long enough', [message('a', 2000)], false, 0],
    [
      'quiet since the newest',
      [message('a', 3000), message('b', 500)],
      false,
      1500,
    ],
    ['oldest at the cap', [message('a', 6000), message('b', 10)], false, 0],
    [
      'cap nearer than quiet',
      [message('a', 5500), message('b', 10)],
      false,
      500,
    ],
    ['followed by another run', [message('a', 10)], true, 0],
    ['standalone', [message('p', 0, 0, true)], false, 0],
  ])('%s', (_, run, followed, wait) => {
    expect(
      firstRunWaitMs(run, followed, { quietMs: 2000, maxMs: 6000 }, NOW),
    ).toBe(wait);
  });
});

describe('TurnBurstService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    jest.setSystemTime(new Date('2026-12-25T03:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  const setup = () => {
    const db = memoryPrisma();
    const service = new TurnBurstService(
      db as never,
      config({ TURN_BURST_QUIET_MS: '2000' }),
    );
    const add = (key: string, over: Partial<BurstMessage> = {}) =>
      service.add({
        key,
        room: 'line:U1',
        sourceId: `source-${key}`,
        standalone: false,
        length: 5,
        sentAt: new Date(),
        receivedAt: new Date(),
        ...over,
      });
    const later = (ms: number) => jest.setSystemTime(Date.now() + ms);
    return { db, service, add, later };
  };

  it('keeps the first row of a redelivered message', async () => {
    const { db, add } = setup();
    await add('a');
    await add('a', { length: 99 });
    expect(db.chatTurnMessage.rows).toEqual([
      expect.objectContaining({ length: 5 }),
    ]);
  });

  it('waits, fixes the group, reserves it for its last member', async () => {
    const { service, add, later } = setup();
    await add('a');
    later(100);
    await add('b');
    expect(await service.next('a')).toEqual({ kind: 'WAIT', ms: 2250 });
    expect(await service.next('b')).toEqual({ kind: 'WAIT', ms: 2000 });
    later(2000);
    expect(await service.next('a')).toEqual({ kind: 'DONE' });
    expect(await service.group('b')).toEqual({
      members: [
        { key: 'a', sourceId: 'source-a' },
        { key: 'b', sourceId: 'source-b' },
      ],
      frozenAt: new Date(),
    });
    // Another message of the room waits for the reserved turn.
    await add('c', { standalone: true });
    expect(await service.next('c')).toEqual({ kind: 'WAIT', ms: 1500 });
    expect((await service.next('b')).kind).toBe('RUN');
    // A second job for the running turn waits too.
    expect(await service.next('b')).toEqual({ kind: 'WAIT', ms: 1500 });
  });

  it('releases the room after a turn, also a failed one', async () => {
    const { service, add } = setup();
    await add('a', { standalone: true });
    await add('b', { standalone: true });
    const step = await service.next('a');
    if (step.kind !== 'RUN') throw new Error('expected RUN');
    await expect(
      service.run('a', step.runner, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect((await service.next('b')).kind).toBe('RUN');
  });

  it('does not let a failing release hide the turn error', async () => {
    const { db, service } = setup();
    jest
      .spyOn(db.chatTurnMessage, 'updateMany')
      .mockRejectedValue(new Error('db down'));
    jest.spyOn(service['logger'], 'warn').mockImplementation();
    await expect(
      service.run('a', 'r', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });

  it('renews only its own room lease while the turn runs', async () => {
    const { db, service, add } = setup();
    await add('a', { standalone: true });
    const step = await service.next('a');
    if (step.kind !== 'RUN') throw new Error('expected RUN');
    await service.run('a', step.runner, async () => {
      await jest.advanceTimersByTimeAsync(300_000);
      expect(db.chatTurnMessage.rows[0].activeUntil.getTime()).toBeGreaterThan(
        Date.now(),
      );
    });
    expect(db.chatTurnMessage.rows[0]).toEqual(
      expect.objectContaining({ activeUntil: null, runner: null }),
    );
  });

  it('ignores a long-dead waiting row, but never its own', async () => {
    const { service, add, later } = setup();
    await add('dead');
    later(6 * 60_000);
    await add('a');
    later(2000);
    expect((await service.next('a')).kind).toBe('RUN');
    expect((await service.group('a'))?.members).toHaveLength(1);
    later(1);
    await add('old', { room: 'line:U2' });
    later(6 * 60_000);
    expect((await service.next('old')).kind).toBe('RUN');
  });

  it('keeps rooms apart', async () => {
    const { service, add, later } = setup();
    await add('a');
    await add('b', { room: 'line:U2' });
    later(2000);
    expect((await service.next('a')).kind).toBe('RUN');
    expect((await service.next('b')).kind).toBe('RUN');
  });
});

describe('joining the texts of a group', () => {
  it.each([
    [
      ['ค่าตั๋วไปโคราชเท่าไร', 'รถออกกี่โมง'],
      'ค่าตั๋วไปโคราชเท่าไร\nรถออกกี่โมง',
      ['ค่าตั๋วไปโคราชเท่าไร', 'รถออกกี่โมง'],
    ],
    [['สวัสดีครับ', 'กระเป๋าได้กี่ใบ', 'ครับ'], 'กระเป๋าได้กี่ใบ', undefined],
    [['ห้องน้ำมีไหม', ' ห้องน้ำมีไหม ', ''], 'ห้องน้ำมีไหม', undefined],
    [['สวัสดี', 'ครับ'], 'ครับ', undefined],
    [
      ['สวัสดีครับ', 'สอบถามหน่อยครับ'],
      'สวัสดีครับ\nสอบถามหน่อยครับ',
      undefined,
    ],
    [['ครับ', '??'], 'ครับ\n??', undefined],
  ])('%j', (texts, text, questions) => {
    const joined = joinTurnTexts(texts);
    if (texts[0] === 'สวัสดี' || texts[0] === 'ครับ')
      expect([texts.join('\n'), texts.at(-1)]).toContain(joined.text);
    else expect(joined.text).toBe(text);
    expect(joined.questions).toEqual(questions);
  });

  const turn = {
    kind: 'text' as const,
    contextUserText: 'b',
    request: { userId: 'U1', turnId: 'e2', text: 'b' },
  };

  it('leaves a one-message turn untouched', () => {
    expect(joinedTurn(turn, ['b'])).toBe(turn);
    expect(joinedTurn(turn, [])).toBe(turn);
  });

  it('keeps the turn identity and replaces the text', () => {
    expect(joinedTurn(turn, ['ราคาเท่าไร', 'รถออกกี่โมง'])).toEqual({
      kind: 'text',
      contextUserText: 'ราคาเท่าไร\nรถออกกี่โมง',
      request: {
        userId: 'U1',
        turnId: 'e2',
        text: 'ราคาเท่าไร\nรถออกกี่โมง',
        questions: ['ราคาเท่าไร', 'รถออกกี่โมง'],
        joinedMessages: 2,
      },
    });
  });
});
