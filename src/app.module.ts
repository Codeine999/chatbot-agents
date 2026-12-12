import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LineModule } from './modules/channels/line/line.module';
import { RegistrationModule } from './modules/registration/registration.module';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './modules/users/users.module';
import { CreditServiceModule } from './modules/usage/credit-point/credit.module';
import { AdminModule } from './modules/admin/admin.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { RedisModule } from './infra/redis/redis.module';
import { RateLimitModule } from './modules/usage/rate-limit/rate-limit.module';
import { AbuseModule } from './modules/abuse/abuse.module';
import { AuthModule } from './modules/admin/auth/auth.module';
import { AiProviderModule } from './modules/ai/ai-provider.module';
import { ProductsModule } from './modules/products/products.module';
import { AppMessageModule } from './modules/channels/app/app-message.module';
import { DecisionLogModule } from './modules/decision-log/decision-log.module';
import { UnansweredQuestionModule } from './modules/decision-log/review/unanswered-question.module';
import { ChannelGatewayModule } from './modules/channels/core/channel-gateway.module';
import { InboxModule } from './modules/channels/inbox/inbox.module';
import { ChatEventsWorkerModule } from './modules/channels/chat-events-worker.module';
import { FacebookModule } from './modules/channels/facebook/facebook.module';
import { LineChatImportModule } from './modules/channels/line/chat-import/line-chat-import.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    RedisModule,
    RateLimitModule,
    AbuseModule,
    AuthModule,
    PrismaModule,
    DecisionLogModule,
    UnansweredQuestionModule,
    AiProviderModule,
    ProductsModule,

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get<string>('REDIS_HOST') ?? 'localhost',
          port: Number(configService.get<string>('REDIS_PORT') ?? 6379),
          password: configService.get<string>('REDIS_PASSWORD') || undefined,
        },
      }),
    }),

    LineModule,
    LineChatImportModule,

    RegistrationModule,

    UsersModule,

    CreditServiceModule,

    AdminModule,

    AppMessageModule,

    // Channel gateway + connectors (each connector is one module import).
    ChannelGatewayModule,
    ChatEventsWorkerModule,
    FacebookModule,
    // Dashboard chat page: one room list over LINE + Facebook.
    InboxModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
