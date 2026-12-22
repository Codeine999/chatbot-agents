import { LineWebhookService } from './line/line-webhook.service';
import { ChannelInboxService } from './core/inbox/channel-inbox.service';

/**
 * Resume-bot starts the room over. The pre-search rewrite must not read the
 * conversation from before it, so the reset time is written AFTER the turn
 * meta is cleared (clearing deletes the whole hash).
 */
describe('resume-bot records the context reset', () => {
  const trace = () => {
    const calls: string[] = [];
    const turnMeta = {
      clear: jest.fn(() => {
        calls.push('turnMeta.clear');
        return Promise.resolve();
      }),
      markContextReset: jest.fn(() => {
        calls.push('turnMeta.markContextReset');
        return Promise.resolve();
      }),
    };
    return { calls, turnMeta };
  };

  it('LINE', async () => {
    const { calls, turnMeta } = trace();
    const prisma = {
      lineConversation: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ lineMember: { lineUserId: 'U1' } }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ status: 'open' }),
      },
    };
    const service = new LineWebhookService(
      prisma as never,
      {} as never,
      {} as never,
      { clear: () => Promise.resolve(calls.push('context.clear')) } as never,
      {} as never,
      { resume: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      turnMeta as never,
    );

    await expect(service.resumeBot('c1')).resolves.toEqual({ status: 'open' });

    expect(calls).toEqual([
      'context.clear',
      'turnMeta.clear',
      'turnMeta.markContextReset',
    ]);
    expect(turnMeta.markContextReset).toHaveBeenCalledWith('c1');
  });

  it('App / Facebook rooms', async () => {
    const { calls, turnMeta } = trace();
    const prisma = {
      channelConversation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ status: 'open' }),
      },
    };
    const service = new ChannelInboxService(
      prisma as never,
      {} as never,
      { resume: jest.fn().mockResolvedValue(undefined) } as never,
      { clear: () => Promise.resolve(calls.push('context.clear')) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      turnMeta as never,
    );
    jest
      .spyOn(service as never, 'requireConversation')
      .mockResolvedValue({ contactId: 'k1' } as never);

    await expect(
      service.resumeBot({ id: 'a1' } as never, 'APP', 'c1'),
    ).resolves.toEqual({ status: 'open' });

    expect(calls).toEqual([
      'context.clear',
      'turnMeta.clear',
      'turnMeta.markContextReset',
    ]);
    expect(turnMeta.markContextReset).toHaveBeenCalledWith('c1');
  });
});
