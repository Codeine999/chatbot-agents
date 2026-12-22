import type Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { TurnMetaStore } from './turn-meta.store';
import { fakeRedis } from '../audit/core-chat.harness';

describe('TurnMetaStore context reset', () => {
  const make = () => {
    const redis = fakeRedis();
    const store = new TurnMetaStore(
      redis as unknown as Redis,
      new ConfigService({}),
    );
    return { redis, store };
  };

  it('remembers when the room context was last cleared', async () => {
    const { store } = make();
    expect((await store.load('c1')).contextResetAt).toBeUndefined();

    const before = Date.now();
    await store.markContextReset('c1');

    const { contextResetAt } = await store.load('c1');
    expect(contextResetAt).toBeGreaterThanOrEqual(before);
    expect(contextResetAt).toBeLessThanOrEqual(Date.now());
  });

  it('survives resume-bot only when written after its clear, which is the order the callers use', async () => {
    const { store } = make();
    await store.markAssistant('c1', 'ANSWERED');

    await store.clear('c1');
    expect((await store.load('c1')).contextResetAt).toBeUndefined();
    await store.markContextReset('c1');

    const meta = await store.load('c1');
    expect(meta.contextResetAt).toBeDefined();
    // The clear wiped everything else the room knew, as resume-bot intends.
    expect(meta.lastAct).toBeUndefined();
  });

  it('keeps the other facts of the room when only the context is cleared', async () => {
    const { store } = make();
    await store.markAssistant('c1', 'ASKED', 'ไปที่ไหนคะ');

    await store.markContextReset('c1');

    const meta = await store.load('c1');
    expect(meta).toMatchObject({ lastAct: 'ASKED', askedText: 'ไปที่ไหนคะ' });
    expect(typeof meta.contextResetAt).toBe('number');
  });

  it('never fails the turn over it when Redis is down', async () => {
    const { redis, store } = make();
    redis.multi = () => {
      throw new Error('redis down');
    };

    await expect(store.markContextReset('c1')).resolves.toBeUndefined();
    await expect(store.markContextReset('')).resolves.toBeUndefined();
  });
});
