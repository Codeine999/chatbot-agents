import type { FileStorageService } from '../../../infra/storage/file-storage.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type {
  ChannelConnector,
  OutboundTarget,
  SendResult,
} from './channel-connector';
import type { ChannelConnectorRegistry } from './channel-connector.registry';
import { ChannelOutboundService } from './channel-outbound.service';

const HOUR = 3600 * 1000;
const OUTSIDE: SendResult = {
  ok: false,
  retryable: false,
  code: 'OUTSIDE_REPLY_WINDOW',
};

function build(
  sender: 'ADMIN' | 'AI',
  lastActiveHoursAgo: number | null,
  replies: SendResult[] = [],
) {
  const sent: OutboundTarget[] = [];
  const connector = {
    kind: 'FACEBOOK',
    enabled: true,
    limits: {
      maxTextLength: 2000,
      replyWindowSec: 24 * 3600,
      humanAgentWindowSec: 7 * 24 * 3600,
    },
    send: jest.fn((target: OutboundTarget) => {
      sent.push(target);
      return Promise.resolve(
        replies.shift() ?? { ok: true, externalMessageId: 'mid-1' },
      );
    }),
  } as unknown as ChannelConnector;
  const update = jest.fn().mockResolvedValue({});
  const prisma = {
    channelMessage: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        sender,
        text: 'สวัสดีค่ะ',
        mediaUrl: null,
        conversation: { channel: 'FACEBOOK' },
        contact: {
          externalUserId: 'psid-1',
          metadata: { accountId: 'page-1' },
          lastActiveAt:
            lastActiveHoursAgo === null
              ? null
              : new Date(Date.now() - lastActiveHoursAgo * HOUR),
        },
      }),
      update,
    },
  };
  const service = new ChannelOutboundService(
    prisma as unknown as PrismaService,
    { find: () => connector } as unknown as ChannelConnectorRegistry,
    {} as FileStorageService,
  );
  const lastError = () => {
    const calls = update.mock.calls as [
      { data: { lastError: string | null } },
    ][];
    return calls.at(-1)?.[0].data.lastError;
  };
  return { service, sent, lastError };
}

describe('ChannelOutboundService reply windows', () => {
  it('answers inside 24 hours without the tag', async () => {
    const { service, sent } = build('ADMIN', 2);
    await expect(service.deliver('m-1')).resolves.toBe('SENT');
    expect(sent).toEqual([{ accountId: 'page-1', externalUserId: 'psid-1' }]);
  });

  it('sends an admin message after 24 hours with the human-agent tag', async () => {
    const { service, sent } = build('ADMIN', 48);
    await expect(service.deliver('m-1')).resolves.toBe('SENT');
    expect(sent).toEqual([
      { accountId: 'page-1', externalUserId: 'psid-1', humanAgent: true },
    ]);
  });

  it('refuses an admin message after 7 days without calling the platform', async () => {
    const { service, sent, lastError } = build('ADMIN', 7 * 24 + 1);
    await expect(service.deliver('m-1')).resolves.toBe('FAILED');
    expect(sent).toEqual([]);
    expect(lastError()).toBe('OUTSIDE_REPLY_WINDOW');
  });

  it('never tags a bot reply', async () => {
    const { service, sent, lastError } = build('AI', 48);
    await expect(service.deliver('m-1')).resolves.toBe('FAILED');
    expect(sent).toEqual([]);
    expect(lastError()).toBe('OUTSIDE_REPLY_WINDOW');
  });

  it('refuses when the customer never wrote', async () => {
    const { service, sent } = build('ADMIN', null);
    await expect(service.deliver('m-1')).resolves.toBe('FAILED');
    expect(sent).toEqual([]);
  });

  it('retries an admin message once with the tag when the platform says the window closed', async () => {
    const { service, sent } = build('ADMIN', 23.99, [OUTSIDE]);
    await expect(service.deliver('m-1')).resolves.toBe('SENT');
    expect(sent).toEqual([
      { accountId: 'page-1', externalUserId: 'psid-1' },
      { accountId: 'page-1', externalUserId: 'psid-1', humanAgent: true },
    ]);
  });

  it('does not retry a bot reply the platform refuses', async () => {
    const { service, sent } = build('AI', 23.99, [OUTSIDE]);
    await expect(service.deliver('m-1')).resolves.toBe('FAILED');
    expect(sent).toHaveLength(1);
  });
});
