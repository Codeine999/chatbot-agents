import { AdminAnalyticsService } from '../../../admin/analytics/admin-analytics.service';
import type { AdminAnalyticsRepository } from '../../../admin/analytics/admin-analytics.repository';
import type { CompanyService } from '../../../admin/company/company.service';
import type { FacebookPageStatsService } from '../../facebook/facebook-page-stats.service';
import { ChannelFollowersService } from './channel-followers.service';
import type { LineAdminService } from './line-admin.service';

const row = (
  timestamp: string,
  channel: 'line' | 'facebook' | null,
  user = 0,
  ai = 0,
  admin = 0,
  system = 0,
) => ({
  timestamp,
  channel,
  user,
  ai,
  admin,
  system,
  total: user + ai + admin + system,
});

// 08:00 on 2 December in Bangkok.
const NOW = new Date('2026-12-02T01:00:00Z');

function build() {
  const company = {
    getCompanyId: jest.fn().mockResolvedValue('company-a'),
    recordFollowerSnapshot: jest.fn().mockResolvedValue(undefined),
    getFollowerChange: jest
      .fn()
      .mockResolvedValue({ changePercent: 2.5, sinceDate: '2026-11-25' }),
  };
  const lineAdmin = {
    getFollowerInsight: jest.fn().mockResolvedValue({
      status: 'ready',
      followers: 120,
      targetedReaches: 100,
      blocks: 3,
    }),
  };
  const facebook = {
    followers: jest.fn().mockResolvedValue({
      pageId: '1001',
      status: 'ready',
      pageName: 'Shop',
      followers: 42,
    }),
  };
  const repository = {
    chatActivity: jest
      .fn()
      .mockResolvedValue([
        row('2026-12-01', 'line', 5, 3, 1, 1),
        row('2026-12-01', 'facebook', 2, 2),
        row('2026-12-02', 'line', 1, 1),
      ]),
  };
  const service = new ChannelFollowersService(
    lineAdmin as unknown as LineAdminService,
    company as unknown as CompanyService,
    facebook as unknown as FacebookPageStatsService,
    new AdminAnalyticsService(
      repository as unknown as AdminAnalyticsRepository,
      company as unknown as CompanyService,
    ),
  );
  return { service, company, lineAdmin, facebook, repository };
}

describe('ChannelFollowersService.overview', () => {
  it('keeps the old LINE fields and adds one list per channel', async () => {
    const { service, repository } = build();
    const result = await service.overview(NOW);

    expect(result).toMatchObject({
      status: 'ready',
      followers: 120,
      targetedReaches: 100,
      blocks: 3,
      changePercent: 2.5,
      sinceDate: '2026-11-25',
    });
    expect(result.line).toHaveLength(1);
    expect(result.line[0]).toMatchObject({ followers: 120 });
    expect(result.facebook[0]).toMatchObject({
      pageId: '1001',
      followers: 42,
      changePercent: null,
    });
    expect(repository.chatActivity).toHaveBeenCalledWith({
      interval: 'day',
      from: '2026-12-01',
      toExclusive: '2026-12-03',
      timeZone: 'Asia/Bangkok',
    });
  });

  it('counts received and sent for today and this month', async () => {
    const result = await build().service.overview(NOW);

    expect(result.line[0].messages).toEqual({
      month: '2026-12',
      date: '2026-12-02',
      timezone: 'Asia/Bangkok',
      today: {
        total: 2,
        received: 1,
        sent: 1,
        sentBy: { ai: 1, admin: 0, system: 0 },
      },
      thisMonth: {
        total: 12,
        received: 6,
        sent: 6,
        sentBy: { ai: 4, admin: 1, system: 1 },
      },
    });
    // No Facebook message today is a real zero.
    expect(result.facebook[0].messages.today.total).toBe(0);
    expect(result.facebook[0].messages.thisMonth).toMatchObject({
      received: 2,
      sent: 2,
    });
  });

  it('returns an empty Facebook list when no Page is connected', async () => {
    const { service, facebook } = build();
    facebook.followers.mockResolvedValue(null);
    await expect(service.overview(NOW)).resolves.toMatchObject({
      facebook: [],
    });
  });

  it('keeps Facebook and message counts when LINE insight fails', async () => {
    const { service, lineAdmin, company } = build();
    lineAdmin.getFollowerInsight.mockRejectedValue(new Error('LINE down'));
    const result = await service.overview(NOW);

    expect(result.status).toBe('unavailable');
    expect(result.followers).toBeNull();
    expect(result.line[0].messages.thisMonth.total).toBe(12);
    expect(result.facebook[0]).toMatchObject({ followers: 42 });
    expect(company.recordFollowerSnapshot).not.toHaveBeenCalled();
  });
});
