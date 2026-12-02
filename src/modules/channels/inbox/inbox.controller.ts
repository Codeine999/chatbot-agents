import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { AdminGuard } from '../../../shared/guards/admin-guard.decorator';
import type { AdminRequest } from '../../admin/admin-jwt-auth.guard';
import { ListAllInboxConversationsQueryDto } from './inbox.dto';
import { InboxService } from './inbox.service';

/**
 * Dashboard chat page: rooms of every inbox channel in one paged list, the
 * tab totals, and a single room. Sending messages and bot mode stay on each
 * channel's own routes. Any admin role, like the channel inboxes.
 */
@AdminGuard()
@Controller('api/admin/inbox/conversations')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  /** `?channel=all|line|facebook&status=&unread=&q=&order=&limit=&cursor=` */
  @Get()
  list(
    @Req() request: AdminRequest,
    @Query() query: ListAllInboxConversationsQueryDto,
  ) {
    return this.inbox.listConversations(this.admin(request), query);
  }

  @Get('counts')
  counts(@Req() request: AdminRequest) {
    return this.inbox.countConversations(this.admin(request));
  }

  @Get(':conversationId')
  get(
    @Req() request: AdminRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.inbox.getConversation(this.admin(request), conversationId);
  }

  private admin(request: AdminRequest) {
    if (!request.admin)
      throw new UnauthorizedException('Admin authentication required');
    return request.admin;
  }
}
