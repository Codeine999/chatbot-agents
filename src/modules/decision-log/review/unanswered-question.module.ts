import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { AiProviderModule } from '../../ai/ai-provider.module';
import { MicroKnowledgeVectorRepository } from '../../ai/embedding/micro-knowledge-vector.repository';
import { CompanyModule } from '../../admin/company/company.module';
import { AdminKnowledgeMicroService } from '../../admin/knowledge/admin-knowledge-micro.service';
import { AdminKnowledgePatternService } from '../../admin/knowledge/admin-knowledge-pattern.service';
import { AiModule } from '../../chatbot/ai.module';
import { UnansweredQuestionController } from './unanswered-question.controller';
import { UnansweredQuestionService } from './unanswered-question.service';

/** Knowledge is written through the admin services, so the cache refreshes. */
@Module({
  imports: [PrismaModule, AiProviderModule, AiModule, CompanyModule],
  controllers: [UnansweredQuestionController],
  providers: [
    UnansweredQuestionService,
    AdminKnowledgePatternService,
    AdminKnowledgeMicroService,
    MicroKnowledgeVectorRepository,
  ],
})
export class UnansweredQuestionModule {}
