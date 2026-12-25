import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../../infra/redis/redis.module';
import type {
  AssistantAct,
  FallbackNotice,
  RoomStateContext,
} from '../../../shared/contracts/chat.types';
import { redactPii } from '../../../utils/text.utils';
import {
  DEFAULT_PHATIC_LIMITS,
  reportedTopics,
} from '../intent/utils/phatic-policy';
import { readTurnUnderstandingConfig } from './turn-understanding.config';

const KEY_PREFIX = 'chat:turnmeta:';
const MAX_ASKED_CHARACTERS = 300;
const MAX_FALLBACK_TOPICS = 3;

const ACTS: readonly AssistantAct[] = [
  'ANSWERED',
  'ASKED',
  'GREETED',
  'ACKED',
  'HANDOFF_NOTICE',
  'FALLBACK',
  'GENERAL',
];

export type TurnMeta = Readonly<{
  lastAct?: AssistantAct;
  lastActAt?: number;
  /** Only with lastAct ASKED: the assistant's own question, never the customer's text. */
  askedText?: string;
  lastAdminAt?: number;
  /** The last time the assistant told the customer that staff would come. */
  handoffNoticeAt?: number;
  /**
   * The last time the room's chat context was cleared (menu, cancel, register,
   * a customer's handoff request, resume-bot). Messages up to then are another
   * conversation as far as the query rewrite is concerned.
   */
  contextResetAt?: number;
  /** Contextual fallback: the last fallback reply that was delivered. */
  fallbackNoticeAt?: number;
  fallbackReply?: string;
  /** Subjects of delivered fallback replies, oldest first. */
  fallbackTopics?: readonly string[];
  /** The last time the same subject was acknowledged again. */
  repeatNoticeAt?: number;
  /** The last "you're welcome" to a waiting customer. */
  thanksNoticeAt?: number;
}>;

/** The assistant's question as kept in TurnMeta and shown to the classifier. */
export function askedTextOf(text: string): string {
  return Array.from(redactPii(text)).slice(0, MAX_ASKED_CHARACTERS).join('');
}

/**
 * Compact, PII-free room state for the classifier and general chat.
 * Undefined on normal open rooms so existing prompts stay byte-for-byte identical.
 */
export function roomStateOf(
  handoffPending: boolean | undefined,
  meta: TurnMeta | undefined,
  now = Date.now(),
  adminActiveWindowSec = DEFAULT_PHATIC_LIMITS.adminActiveWindowSec,
): RoomStateContext | undefined {
  if (!handoffPending) return undefined;

  const waitingSinceMinutes =
    meta?.handoffNoticeAt !== undefined && now >= meta.handoffNoticeAt
      ? Math.floor((now - meta.handoffNoticeAt) / 60_000)
      : undefined;
  const adminRecentlyReplied =
    meta?.lastAdminAt !== undefined &&
    meta.lastAdminAt > (meta.lastActAt ?? 0) &&
    now >= meta.lastAdminAt &&
    (now - meta.lastAdminAt) / 1000 <= adminActiveWindowSec;

  return {
    waitingForStaff: true,
    ...(meta?.lastAct ? { lastAssistantAct: meta.lastAct } : {}),
    ...(waitingSinceMinutes !== undefined ? { waitingSinceMinutes } : {}),
    ...(adminRecentlyReplied ? { adminRecentlyReplied: true } : {}),
  };
}

@Injectable()
export class TurnMetaStore {
  private readonly logger = new Logger(TurnMetaStore.name);
  private readonly ttlSec: number;
  readonly adminActiveWindowSec: number;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService,
  ) {
    const settings = readTurnUnderstandingConfig(config);
    this.ttlSec = settings.turnMetaTtlSec;
    this.adminActiveWindowSec = settings.limits.adminActiveWindowSec;
  }

  /** A Redis failure degrades to "nothing known", which routes as today. */
  async load(conversationId: string): Promise<TurnMeta> {
    if (!conversationId) return {};

    try {
      return this.parse(await this.redis.hgetall(this.key(conversationId)));
    } catch (error) {
      this.warn('load', conversationId, error);
      return {};
    }
  }

  /** The assistant's reply was sent. */
  async markAssistant(
    conversationId: string,
    act: AssistantAct,
    askedText?: string,
  ): Promise<void> {
    if (!conversationId) return;

    const key = this.key(conversationId);
    const now = String(Date.now());
    const fields: Record<string, string> = { lastAct: act, lastActAt: now };
    if (act === 'HANDOFF_NOTICE') fields.handoffNoticeAt = now;
    if (act === 'ASKED' && askedText) fields.askedText = askedText;

    try {
      const pipeline = this.redis.multi().hset(key, fields);
      if (act !== 'ASKED' || !askedText) pipeline.hdel(key, 'askedText');
      await this.run(pipeline.expire(key, this.ttlSec));
    } catch (error) {
      this.warn('markAssistant', conversationId, error);
    }
  }

  /**
   * Staff were requested without a reply being sent (a photo goes straight to
   * an admin), so no delivery will record it. Only the notice time is set:
   * the assistant did not say anything, so its last act stays as it was.
   */
  async markHandoffNotice(conversationId: string): Promise<void> {
    if (!conversationId) return;

    const key = this.key(conversationId);
    try {
      await this.run(
        this.redis
          .multi()
          .hset(key, { handoffNoticeAt: String(Date.now()) })
          .expire(key, this.ttlSec),
      );
    } catch (error) {
      this.warn('markHandoffNotice', conversationId, error);
    }
  }

  /** A contextual fallback reply was delivered. */
  async markFallbackNotice(
    conversationId: string,
    notice: FallbackNotice,
  ): Promise<void> {
    if (!conversationId) return;

    const key = this.key(conversationId);
    const now = String(Date.now());
    try {
      const fields: Record<string, string> = {};
      if (notice.kind === 'REPEAT') fields.repeatNoticeAt = now;
      if (notice.kind === 'THANKS') fields.thanksNoticeAt = now;
      if (notice.kind === 'FALLBACK') {
        const meta = this.parse(await this.redis.hgetall(key));
        // An admin answered or the room started over: those are settled.
        const topics = [...reportedTopics(meta)];
        const topic = notice.topic?.replace(/\s+/g, ' ').trim();
        if (topic && !topics.includes(topic)) topics.push(topic);
        fields.fallbackNoticeAt = now;
        fields.fallbackReply = notice.text ?? '';
        fields.fallbackTopics = topics.slice(-MAX_FALLBACK_TOPICS).join('\n');
      }
      await this.run(
        this.redis.multi().hset(key, fields).expire(key, this.ttlSec),
      );
    } catch (error) {
      this.warn('markFallbackNotice', conversationId, error);
    }
  }

  /** An admin message was accepted by the platform. */
  async markAdmin(conversationId: string): Promise<void> {
    if (!conversationId) return;

    const key = this.key(conversationId);
    try {
      await this.run(
        this.redis
          .multi()
          .hset(key, { lastAdminAt: String(Date.now()) })
          .expire(key, this.ttlSec),
      );
    } catch (error) {
      this.warn('markAdmin', conversationId, error);
    }
  }

  /**
   * The room's chat context was cleared. Written after the clear on purpose:
   * resume-bot deletes the whole hash first and this must survive it.
   */
  async markContextReset(conversationId: string): Promise<void> {
    if (!conversationId) return;

    const key = this.key(conversationId);
    try {
      await this.run(
        this.redis
          .multi()
          .hset(key, { contextResetAt: String(Date.now()) })
          .expire(key, this.ttlSec),
      );
    } catch (error) {
      this.warn('markContextReset', conversationId, error);
    }
  }

  /** Resume-bot: the room starts over, like its chat context. */
  async clear(conversationId: string): Promise<void> {
    if (!conversationId) return;

    try {
      await this.redis.del(this.key(conversationId));
    } catch (error) {
      this.warn('clear', conversationId, error);
    }
  }

  private key(conversationId: string): string {
    return `${KEY_PREFIX}${conversationId}`;
  }

  /** A command that fails inside MULTI does not throw; look for it. */
  private async run(pipeline: ReturnType<Redis['multi']>): Promise<void> {
    const results = await pipeline.exec();
    const failed = results?.find(([error]) => error);
    if (failed?.[0]) throw failed[0];
  }

  private parse(raw: Record<string, string>): TurnMeta {
    const act = ACTS.find((value) => value === raw.lastAct);
    const time = (value: string | undefined) => {
      const parsed = Number(value);
      return value !== undefined && Number.isFinite(parsed) && parsed > 0
        ? parsed
        : undefined;
    };

    return {
      ...(act ? { lastAct: act } : {}),
      ...(time(raw.lastActAt) ? { lastActAt: time(raw.lastActAt) } : {}),
      ...(raw.askedText ? { askedText: raw.askedText } : {}),
      ...(time(raw.lastAdminAt) ? { lastAdminAt: time(raw.lastAdminAt) } : {}),
      ...(time(raw.handoffNoticeAt)
        ? { handoffNoticeAt: time(raw.handoffNoticeAt) }
        : {}),
      ...(time(raw.contextResetAt)
        ? { contextResetAt: time(raw.contextResetAt) }
        : {}),
      ...(time(raw.fallbackNoticeAt)
        ? { fallbackNoticeAt: time(raw.fallbackNoticeAt) }
        : {}),
      ...(raw.fallbackReply ? { fallbackReply: raw.fallbackReply } : {}),
      ...(raw.fallbackTopics
        ? { fallbackTopics: raw.fallbackTopics.split('\n') }
        : {}),
      ...(time(raw.repeatNoticeAt)
        ? { repeatNoticeAt: time(raw.repeatNoticeAt) }
        : {}),
      ...(time(raw.thanksNoticeAt)
        ? { thanksNoticeAt: time(raw.thanksNoticeAt) }
        : {}),
    };
  }

  private warn(action: string, conversationId: string, error: unknown): void {
    // Optional state: never fail a turn or a delivery over it.
    this.logger.warn(
      `turn meta ${action} failed conversation=${conversationId}: ${String(error)}`,
    );
  }
}
