import { Controller, Get, Req } from '@nestjs/common';
import { AdminGuard } from '../../../../shared/guards/admin-guard.decorator';
import type { AdminRequest } from '../../../admin/admin-jwt-auth.guard';
import { CompanyService } from '../../../admin/company/company.service';
import { ChannelFollowersService } from './channel-followers.service';
import { LineAdminService } from './line-admin.service';

@AdminGuard()
@Controller('api/line/admin')
export class LineAdminController {
  constructor(
    private readonly companyService: CompanyService,
    private readonly lineAdminService: LineAdminService,
    private readonly channelFollowers: ChannelFollowersService,
  ) {}

  /** `aiProviderSettings` carries full model ids for `dev`; others get the family only. */
  @Get('info')
  getInfo(@Req() request: AdminRequest) {
    return this.lineAdminService.getBotInfo(request.admin?.role === 'dev');
  }

  /**
   * Followers and message counts per channel (`line`, `facebook`). The
   * top-level fields are LINE's, as before.
   */
  @Get('followers')
  getFollowers() {
    return this.channelFollowers.overview();
  }

  @Get('message-usage')
  async getMessageUsage() {
    const [sentThisMonth, quota] = await Promise.all([
      this.companyService.getMonthlyMessageCount(),
      this.lineAdminService.getMessageQuotaConsumption(),
    ]);

    return {
      sentThisMonth,
      quotaUsed: quota.totalUsage,
    };
  }
}
