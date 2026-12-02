import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { AdminRequest } from '../../../admin/admin-jwt-auth.guard';
import { AdminImageUploadService } from '../../media/admin-image-upload.service';
import { AdminGuard } from '../../../../shared/guards/admin-guard.decorator';
import {
  GetLineMessagesQueryDto,
  SendLineMessageDto,
} from '../dto/line-admin.dto';
import { LineWebhookService } from '../line-webhook.service';
import { ListInboxConversationsQueryDto } from '../../../../shared/inbox/inbox-page';
import { UpdateRoomStatusDto } from '../../../../shared/inbox/room-status';

@Controller('api/line')
export class LineController {
  constructor(
    private readonly lineWebhookService: LineWebhookService,
    private readonly images: AdminImageUploadService,
  ) {}

  @Get('conversations')
  @AdminGuard()
  listConversations(@Query() query: ListInboxConversationsQueryDto) {
    return this.lineWebhookService.listConversations(query);
  }

  @Post('conversations/:conversationId/read')
  @AdminGuard()
  markConversationRead(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.markConversationRead(conversationId);
  }

  @Get('deliveries')
  @AdminGuard()
  deliveries() {
    return this.lineWebhookService.listDeliveries();
  }

  @Get('webhooks/failed')
  @AdminGuard('dev', 'owner')
  failedWebhooks() {
    return this.lineWebhookService.listFailedWebhookEvents();
  }

  @Post('conversations/:conversationId/resume-bot')
  @AdminGuard()
  resumeBot(@Param('conversationId', ParseUUIDPipe) conversationId: string) {
    return this.lineWebhookService.resumeBot(conversationId);
  }

  @Post('conversations/:conversationId/pause-bot')
  @AdminGuard()
  pauseBot(@Param('conversationId', ParseUUIDPipe) conversationId: string) {
    return this.lineWebhookService.pauseBot(conversationId);
  }

  @Post('conversations/:conversationId/admin-hold')
  @AdminGuard()
  holdBotForAdmin(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.holdBotForAdmin(conversationId);
  }

  /** `{ status: 'open' | 'done' }`; done = chat finished, the bot still answers. */
  @Patch('conversations/:conversationId/status')
  @AdminGuard()
  setStatus(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() body: UpdateRoomStatusDto,
  ) {
    return this.lineWebhookService.setConversationStatus(conversationId, body);
  }

  @Get('conversations/:conversationId/stats')
  @AdminGuard()
  getConversationStats(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.getConversationStats(conversationId);
  }

  @Get('conversations/:conversationId/messages')
  @AdminGuard()
  getConversationMessages(
    @Param('conversationId') conversationId: string,
    @Query() query: GetLineMessagesQueryDto,
  ) {
    return this.lineWebhookService.getConversationMessages(
      conversationId,
      query,
    );
  }

  /** Multipart: `image` (JPEG/PNG/WebP/GIF, ≤5MB) and optional `clientRequestId`. */
  @Post('conversations/:conversationId/images')
  @AdminGuard()
  async sendAdminImage(
    @Req() request: AdminRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.sendAdminImage(
      conversationId,
      await this.images.parse(request),
      request.admin?.id,
    );
  }

  @Post('conversations/:conversationId/messages')
  @AdminGuard()
  sendAdminMessage(
    @Req() request: AdminRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() body: SendLineMessageDto,
  ) {
    return this.lineWebhookService.sendAdminMessage(
      conversationId,
      body,
      request.admin?.id,
    );
  }
}

@AdminGuard()
@Controller('api/conversations')
export class LineConversationController {
  constructor(
    private readonly lineWebhookService: LineWebhookService,
    private readonly images: AdminImageUploadService,
  ) {}

  @Get()
  listConversations(@Query() query: ListInboxConversationsQueryDto) {
    return this.lineWebhookService.listConversations(query);
  }

  @Post(':conversationId/read')
  markConversationRead(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.markConversationRead(conversationId);
  }

  @Get(':conversationId/stats')
  getConversationStats(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.getConversationStats(conversationId);
  }

  @Get(':conversationId/messages')
  getConversationMessages(
    @Param('conversationId') conversationId: string,
    @Query() query: GetLineMessagesQueryDto,
  ) {
    return this.lineWebhookService.getConversationMessages(
      conversationId,
      query,
    );
  }

  /** Multipart: `image` (JPEG/PNG/WebP/GIF, ≤5MB) and optional `clientRequestId`. */
  @Post(':conversationId/images')
  async sendAdminImage(
    @Req() request: AdminRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.lineWebhookService.sendAdminImage(
      conversationId,
      await this.images.parse(request),
      request.admin?.id,
    );
  }

  @Post(':conversationId/messages')
  sendAdminMessage(
    @Req() request: AdminRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() body: SendLineMessageDto,
  ) {
    return this.lineWebhookService.sendAdminMessage(
      conversationId,
      body,
      request.admin?.id,
    );
  }
}
