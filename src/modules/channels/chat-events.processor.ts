import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { ChannelEventsProcessor } from './core/channel-events.processor';
import { ChannelRoomBusyError } from './core/channel-inbound.service';
import {
  CHANNEL_EVENT_JOB,
  type ChannelEventJobData,
} from './core/channel-events.queue';
import { LineEventsProcessor } from './line/worker/line-events.processor';
import {
  LINE_EVENT_JOB,
  LINE_EVENT_RETRY_JOB,
  type LineEventJobData,
} from './line/worker/line-events.queue';
import {
  CHAT_EVENTS_CONCURRENCY,
  CHAT_EVENTS_QUEUE,
  CHAT_EVENTS_RATE_LIMIT,
  chatEventsWorkerSettings,
} from '../conversation/queue/chat-events.queue';
import { describeJobError } from '../conversation/queue/job-error';

/**
 * The only worker of the shared queue. It owns concurrency and the rate
 * limit; what a job means belongs to the handler its name routes to.
 */
@Processor(CHAT_EVENTS_QUEUE, {
  concurrency: CHAT_EVENTS_CONCURRENCY,
  limiter: { ...CHAT_EVENTS_RATE_LIMIT },
})
export class ChatEventsProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(ChatEventsProcessor.name);
  private readonly settings: ReturnType<typeof chatEventsWorkerSettings>;

  constructor(
    private readonly line: LineEventsProcessor,
    private readonly channels: ChannelEventsProcessor,
    config: ConfigService,
  ) {
    super();
    this.settings = chatEventsWorkerSettings(config);
  }

  // The worker exists once every module has initialised. BullMQ reads
  // `concurrency` and `opts.limiter` on each fetch, so this takes effect
  // from the next job on.
  onApplicationBootstrap() {
    const { concurrency, rateLimit } = this.settings;
    this.worker.concurrency = concurrency;
    this.worker.opts.limiter = { ...rateLimit };
    this.logger.log(
      `Chat events worker concurrency=${concurrency}, limiter=${rateLimit.max}/${rateLimit.duration}ms`,
    );
  }

  /**
   * The webhook already answered 200, so this line is the only sign that a
   * message was not processed.
   */
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    const final =
      error instanceof UnrecoverableError || job.attemptsMade >= attempts;
    // Waiting for the room's earlier message is normal until retries run out.
    if (!final && error instanceof ChannelRoomBusyError) return;
    const line = `Job ${job.name} ${job.id} failed (attempt ${job.attemptsMade}/${attempts}, ${final ? 'final' : 'will retry'}): ${describeJobError(error)}`;
    if (final) this.logger.error(line);
    else this.logger.warn(line);
  }

  /**
   * A handler returns the ms to wait when its message is not due yet. The job
   * is delayed rather than held in a worker slot; that uses no attempt.
   */
  async process(job: Job, token?: string): Promise<void> {
    const wait = await this.dispatch(job);
    if (typeof wait !== 'number') return;
    await job.moveToDelayed(Date.now() + wait, token);
    throw new DelayedError();
  }

  private dispatch(job: Job): Promise<number | void> {
    switch (job.name) {
      case LINE_EVENT_JOB:
        return this.line.process(job as Job<LineEventJobData>);
      case LINE_EVENT_RETRY_JOB:
        return this.line.processRetry(job as Job<LineEventJobData>);
      case CHANNEL_EVENT_JOB:
        return this.channels.process(job as Job<ChannelEventJobData>);
      default:
        throw new UnrecoverableError(`Unknown chat event job: ${job.name}`);
    }
  }
}
