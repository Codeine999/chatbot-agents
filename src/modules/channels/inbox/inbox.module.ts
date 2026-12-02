import { Module } from '@nestjs/common';
import { CommerceAccessModule } from '../../commerce/commerce-access.module';
import { ChannelGatewayModule } from '../core/channel-gateway.module';
import { LineModule } from '../line/line.module';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';

/** The dashboard's combined room list over every inbox channel. */
@Module({
  imports: [LineModule, ChannelGatewayModule, CommerceAccessModule],
  controllers: [InboxController],
  providers: [InboxService],
})
export class InboxModule {}
