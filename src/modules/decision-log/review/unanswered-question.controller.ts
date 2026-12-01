import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { AdminRequest } from '../../admin/admin-jwt-auth.guard';
import { CreateAdminAnswerPatternDto } from '../../admin/knowledge/dto/admin-answer-pattern.dto';
import { CreateAdminMicroKnowledgeDto } from '../../admin/knowledge/dto/admin-micro-knowledge.dto';
import { AdminGuard } from '../../../shared/guards/admin-guard.decorator';
import {
  AttachToAnswerPatternDto,
  AttachToMicroKnowledgeDto,
  ListUnansweredQuestionsQueryDto,
  UnansweredQuestionIdParamDto,
  UnansweredQuestionKnowledgeParamDto,
  UpdateQuestionReviewDto,
} from './unanswered-question.dto';
import { UnansweredQuestionService } from './unanswered-question.service';

/**
 * Customer questions the bot could not answer (fallback turns), and turning
 * them into knowledge. Bodies are those of the admin knowledge endpoints; the
 * customer's text is added first to `questionExamples`. Open to every admin
 * role, unlike the rest of the decision log (dev, owner). Knowledge writes are
 * billed embeddings.
 */
@AdminGuard()
@Controller('api/admin/decision-logs/unanswered')
export class UnansweredQuestionController {
  constructor(private readonly questions: UnansweredQuestionService) {}

  /** Newest first, open ones by default; pass `nextCursor` back as `cursor`. */
  @Get()
  list(@Query() query: ListUnansweredQuestionsQueryDto) {
    return this.questions.list(query);
  }

  /** Body of POST /api/admin/knowledge-patterns. */
  @Post(':id/answer-patterns')
  createAnswerPattern(
    @Req() request: AdminRequest,
    @Param() { id }: UnansweredQuestionIdParamDto,
    @Body() body: CreateAdminAnswerPatternDto,
  ) {
    return this.questions.createAnswerPattern(id, body, request.admin?.id);
  }

  /** Body of POST /api/admin/knowledge-micro. */
  @Post(':id/micro-knowledge')
  createMicroKnowledge(
    @Req() request: AdminRequest,
    @Param() { id }: UnansweredQuestionIdParamDto,
    @Body() body: CreateAdminMicroKnowledgeDto,
  ) {
    return this.questions.createMicroKnowledge(id, body, request.admin?.id);
  }

  /** Body of PATCH /api/admin/knowledge-patterns/:id; `{}` adds only the question. */
  @Patch(':id/answer-patterns/:knowledgeId')
  attachToAnswerPattern(
    @Req() request: AdminRequest,
    @Param() { id, knowledgeId }: UnansweredQuestionKnowledgeParamDto,
    @Body() body: AttachToAnswerPatternDto,
  ) {
    return this.questions.attachToAnswerPattern(
      id,
      knowledgeId,
      body,
      request.admin?.id,
    );
  }

  /** Body of PATCH /api/admin/knowledge-micro/:id; `{}` adds only the question. */
  @Patch(':id/micro-knowledge/:knowledgeId')
  attachToMicroKnowledge(
    @Req() request: AdminRequest,
    @Param() { id, knowledgeId }: UnansweredQuestionKnowledgeParamDto,
    @Body() body: AttachToMicroKnowledgeDto,
  ) {
    return this.questions.attachToMicroKnowledge(
      id,
      knowledgeId,
      body,
      request.admin?.id,
    );
  }

  /** DISMISSED: nothing to add. OPEN: undo a review. */
  @Patch(':id/review')
  review(
    @Req() request: AdminRequest,
    @Param() { id }: UnansweredQuestionIdParamDto,
    @Body() body: UpdateQuestionReviewDto,
  ) {
    return this.questions.updateReview(id, body, request.admin?.id);
  }

  /** Removes it from this list (all statuses); the decision log is kept. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Req() request: AdminRequest,
    @Param() { id }: UnansweredQuestionIdParamDto,
  ) {
    return this.questions.remove(id, request.admin?.id);
  }
}
