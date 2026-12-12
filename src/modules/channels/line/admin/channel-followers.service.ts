import { Injectable, Logger } from '@nestjs/common';
import { AdminAnalyticsService } from '../../../admin/analytics/admin-analytics.service';
import { CompanyService } from '../../../admin/company/company.service';
import { FacebookPageStatsService } from '../../facebook/facebook-page-stats.service';
import { LineAdminService } from './line-admin.service';

type SenderCounts = {
  user: number;
  ai: number;
  admin: number;
  system: number;
  total: number;
};

/**
 * `sent` is only what an admin sent. AI answers and fixed bot replies are under
 * `automated`, so `total` = `received` + `sent` + both of those.
 */
function toMessageCounts({ user, ai, admin, system, total }: SenderCounts) {
  return { total, received: user, sent: admin, automated: { ai, system } };
}

/**
 * Followers and message counts per channel for the dashboard. Followers come
 * from LINE and Graph; message counts come from our own history, because Meta
 * has no API that counts the messages of ordinary chats.
 */
@Injectable()
export class ChannelFollowersService {
  private readonly logger = new Logger(ChannelFollowersService.name);

  constructor(
    private readonly lineAdmin: LineAdminService,
    private readonly company: CompanyService,
    private readonly facebookStats: FacebookPageStatsService,
    private readonly analytics: AdminAnalyticsService,
  ) {}

  async overview(now = new Date()) {
    const companyId = await this.company.getCompanyId();
    const [line, page, counts] = await Promise.all([
      this.lineFollowers(now),
      this.facebookStats.followers(companyId),
      this.analytics.getChannelMessageCounts(now),
    ]);
    const messagesOf = (channel: 'line' | 'facebook') => ({
      month: counts.month,
      date: counts.date,
      timezone: counts.timezone,
      today: toMessageCounts(counts.today[channel]),
      thisMonth: toMessageCounts(counts.thisMonth[channel]),
    });

    return {
      // LINE at the top level is the original response; new clients read the
      // per-channel lists.
      ...line,
      line: [{ ...line, messages: messagesOf('line') }],
      // Empty when no Page is connected. Followers are not stored per day yet,
      // so there is no change to report.
      facebook: page
        ? [
            {
              ...page,
              changePercent: null,
              sinceDate: null,
              messages: messagesOf('facebook'),
            },
          ]
        : [],
    };
  }

  private async lineFollowers(now: Date) {
    const insight = await this.lineAdmin
      .getFollowerInsight(this.formatDate(now))
      .catch((error: unknown) => {
        this.logger.warn(`LINE follower insight failed: ${String(error)}`);
        return { status: 'unavailable' as const };
      });

    if (insight.status !== 'ready' || insight.followers === undefined) {
      return {
        status: insight.status,
        followers: null,
        targetedReaches: null,
        blocks: null,
        changePercent: null,
        sinceDate: null,
      };
    }

    await this.company.recordFollowerSnapshot(now, {
      followerCount: insight.followers,
      targetedReaches: insight.targetedReaches,
      blockCount: insight.blocks,
    });

    const change = await this.company.getFollowerChange(insight.followers, now);

    return {
      status: insight.status,
      followers: insight.followers,
      targetedReaches: insight.targetedReaches ?? null,
      blocks: insight.blocks ?? null,
      changePercent: change.changePercent,
      sinceDate: change.sinceDate,
    };
  }

  private formatDate(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}${month}${day}`;
  }
}
