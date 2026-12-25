import { Module } from '@nestjs/common';
import { StorageModule } from '../../../infra/storage/storage.module';
import { AdminImageUploadModule } from '../media/admin-image-upload.module';
import { PrismaModule } from '../../../prisma/prisma.module';
import { NotificationModule } from '../../admin/notification/notification.module';
import { ChatbotModule } from '../../chatbot/chatbot.module';
import { CommerceAccessModule } from '../../commerce/commerce-access.module';
import { MessagingModule } from '../../conversation/message/messaging.module';
import { ChatEventsQueueModule } from '../../conversation/queue/chat-events-queue.module';
import { ChannelConnectorRegistry } from './channel-connector.registry';
import { ChannelEventsProcessor } from './channel-events.processor';
import { ChannelImageArchiveService } from './channel-image-archive.service';
import { ChannelFileArchiveService } from './channel-file-archive.service';
import { ChannelStoreHandoff } from './channel-handoff.handler';
import { ChannelInboundService } from './channel-inbound.service';
import { ChannelIngressService } from './channel-ingress.service';
import { ChannelOutboundService } from './channel-outbound.service';
import { ChannelStoreAdapter } from './channel-store.adapter';
import { ChannelWebhookController } from './channel-webhook.controller';
import { ChannelInboxController } from './inbox/channel-inbox.controller';
import { ChannelInboxService } from './inbox/channel-inbox.service';
import { TurnBurstModule } from '../../conversation/burst/turn-burst.module';

/**
 * Hub of every non-LINE channel: webhook ingress, the shared
 * channel* store, outbound delivery, handoff and the admin inbox. Platforms
 * plug in as connectors (see ./facebook); the chatbot never sees which one.
 */
@Module({
  imports: [
    PrismaModule,
    ChatbotModule,
    MessagingModule,
    NotificationModule,
    CommerceAccessModule,
    ChatEventsQueueModule,
    StorageModule,
    AdminImageUploadModule,
    TurnBurstModule,
  ],
  controllers: [ChannelWebhookController, ChannelInboxController],
  providers: [
    ChannelConnectorRegistry,
    ChannelOutboundService,
    ChannelImageArchiveService,
    ChannelFileArchiveService,
    ChannelStoreAdapter,
    ChannelInboundService,
    ChannelIngressService,
    ChannelEventsProcessor,
    ChannelStoreHandoff,
    ChannelInboxService,
  ],
  exports: [
    ChannelConnectorRegistry,
    ChannelStoreAdapter,
    ChannelEventsProcessor,
    ChannelInboxService,
  ],
})
export class ChannelGatewayModule {}
