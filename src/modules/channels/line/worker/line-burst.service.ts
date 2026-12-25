import { Injectable } from '@nestjs/common';
import { TurnBurstService } from '../../../conversation/burst/turn-burst.service';
import { TurnStandaloneService } from '../../../conversation/burst/turn-standalone.service';
import type { LineWebhookEvent } from '../dto/line';
import { LineWebhookService } from '../line-webhook.service';

/**
 * The grouped path of a LINE message: store it, wait for the rest of the
 * burst, then run one turn for the group (see TurnBurstService).
 */
@Injectable()
export class LineBurstService {
  constructor(
    private readonly burst: TurnBurstService,
    private readonly webhooks: LineWebhookService,
    private readonly standalone: TurnStandaloneService,
  ) {}

  /** Group and room chats keep today's path: a reply must not cross chats. */
  applies(event: LineWebhookEvent): boolean {
    if (!this.burst.enabled) return false;
    const source = event.source?.type;
    if (source === 'group' || source === 'room') return false;
    return (
      event.type === 'postback' ||
      (event.type === 'message' &&
        ['text', 'image', 'sticker'].includes(event.message.type))
    );
  }

  /** Stores the message and puts it in its room's burst. */
  async enqueue(event: LineWebhookEvent): Promise<void> {
    const userId = event.source?.userId;
    if (!userId) return;
    const message = event.type === 'message' ? event.message : undefined;
    // The inbox shows each message at once. A postback has no message id to
    // dedupe on, so it is stored when its turn runs.
    if (message) await this.webhooks.saveIncomingEvent(event);

    const text = message?.type === 'text' ? message.text : undefined;
    await this.burst.add({
      key: event.webhookEventId,
      room: `line:${userId}`,
      sourceId: message?.id ?? null,
      standalone:
        text === undefined ||
        (await this.standalone.isStandalone(userId, text)),
      length: text?.length ?? 0,
      sentAt: new Date(event.timestamp || Date.now()),
      receivedAt: new Date(),
    });
  }

  /** One job run: returns the ms to wait, or nothing when the job is done. */
  async next(
    event: LineWebhookEvent,
    runClaimed: () => Promise<void>,
  ): Promise<number | void> {
    const key = event.webhookEventId;
    const step = await this.burst.next(key);
    if (step.kind === 'WAIT') return step.ms;
    if (step.kind === 'DONE') return;
    await this.burst.run(key, step.runner, runClaimed);
  }
}
