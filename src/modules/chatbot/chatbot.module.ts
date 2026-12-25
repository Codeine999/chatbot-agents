import { Module } from '@nestjs/common';
import { RegistrationModule } from '../registration/registration.module';
import { RegistrationFlowService } from '../registration/registration-flow.service';
import { RegisterParser } from '../registration/utils/register.parser';
import { RegisterValidator } from '../registration/utils/register.validator';
import { ChatbotService } from './chatbot.service';
import { RuleIntentService } from './intent/rule-intent.service';
import { IntentRouterService } from './intent/intent-router.service';
import { ReplyTemplateService } from '../../shared/templates/answer-template.service';
import { ChannelHandoffRegistry } from '../session/channel-handoff.registry';
import { UserSessionService } from '../session/user-session.service';
import { AiModule } from './ai.module';
import { NotificationModule } from '../admin/notification/notification.module';
import { LoadContextService } from './context/load-context.service';
import { ConversationHistoryService } from './context/conversation-history.service';
import { TurnMetaStore } from './state/turn-meta.store';
import { StickerIntentService } from './intent/sticker-intent.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { RichMenuReplyCacheService } from './menu/rich-menu-reply-cache.service';
import { TurnBurstModule } from '../conversation/burst/turn-burst.module';

@Module({
  imports: [
    PrismaModule,
    RegistrationModule,
    AiModule,
    NotificationModule,
    TurnBurstModule,
  ],
  providers: [
    ChatbotService,
    RuleIntentService,
    IntentRouterService,
    ReplyTemplateService,
    UserSessionService,
    ChannelHandoffRegistry,
    LoadContextService,
    ConversationHistoryService,
    TurnMetaStore,
    StickerIntentService,
    RichMenuReplyCacheService,
    RegistrationFlowService,
    RegisterParser,
    RegisterValidator,
  ],
  exports: [
    RuleIntentService,
    ChatbotService,
    RichMenuReplyCacheService,
    ReplyTemplateService,
    UserSessionService,
    ChannelHandoffRegistry,
    LoadContextService,
    TurnMetaStore,
  ],
})
export class ChatbotModule {}
