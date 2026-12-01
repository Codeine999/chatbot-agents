import { Controller, Get, Query } from '@nestjs/common';
import { AdminGuard } from '../../shared/guards/admin-guard.decorator';
import { DecisionLogQueryService } from './decision-log-query.service';
import { DecisionLogReportQueryDto } from './dto/decision-log-query.dto';

/** Debug view of how the bot decided each turn: devs only. */
@AdminGuard('dev')
@Controller('api/admin/decision-logs/report')
export class DecisionLogReportController {
  constructor(private readonly logs: DecisionLogQueryService) {}

  /**
   * Customer question, final reply, routing, retrieval and fallback reason per
   * turn, newest first, with answer-type counts. Filter by `channel` and
   * `isFallback`; pass `nextCursor` back as `cursor` for the next page.
   */
  @Get()
  report(@Query() query: DecisionLogReportQueryDto) {
    return this.logs.report(query);
  }
}
