import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../infra/redis/redis.module';
import {
  ConversationSession,
  ConversationFlow,
  ConversationStatus,
} from './types/session.types';
import { ChannelHandoffRegistry } from './channel-handoff.registry';
import type {
  AdminRequestResult,
  HandoffContext,
} from './channel-handoff.registry';

export type { ConversationSession } from './types/session.types';

const SESSION_KEY_PREFIX = 'chat:session:';
const DEFAULT_SESSION_TTL_SEC = 30 * 60;

/** How long a manual per-customer pause lasts unless an admin resumes the bot first. */
export const BOT_PAUSE_TTL_SEC = 7 * 86_400;

/**
 * ADMIN hold after an admin reply, unless the bot is already paused: a manual
 * PAUSE outlives the short ADMIN window, so an admin reply must not shorten it.
 */
const HOLD_FOR_ADMIN_SCRIPT = `
if redis.call('GET', KEYS[1]) == 'PAUSE' then return 0 end
redis.call('SET', KEYS[1], 'ADMIN', 'EX', ARGV[1])
return 1`;

/** Parse `AUTO_MUTE_WHEN_REPLY` (e.g. `10m` or `600` / `600s`) into seconds. */
export function parseAutoMuteWhenReplySec(value: unknown): number {
  const raw = value ?? '10m';
  const duration =
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
  const match = /^(\d+)(s|m)?$/.exec(duration.trim());
  if (!match || Number(match[1]) < 1) {
    throw new Error(
      'AUTO_MUTE_WHEN_REPLY must be positive seconds or a duration such as 10m',
    );
  }
  return Number(match[1]) * (match[2] === 'm' ? 60 : 1);
}

@Injectable()
export class UserSessionService {
  private readonly logger = new Logger(UserSessionService.name);
  private readonly sessionTtlSec: number;
  private readonly muteTtlSec: number;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    configService: ConfigService,
    private readonly handoffs: ChannelHandoffRegistry,
  ) {
    this.sessionTtlSec = this.positiveInteger(
      configService.get('CHAT_SESSION_TTL_SEC'),
      DEFAULT_SESSION_TTL_SEC,
    );
    this.muteTtlSec = parseAutoMuteWhenReplySec(
      configService.get('AUTO_MUTE_WHEN_REPLY'),
    );
  }

  /**
   * Read the workflow session and atomically refresh its expiry (sliding TTL).
   * Corrupt or mismatched values are deleted instead of entering a flow with
   * untrusted state.
   */
  async get(userId: string): Promise<ConversationSession | undefined> {
    const key = this.sessionKey(userId);
    const raw = await this.redis.getex(key, 'EX', this.sessionTtlSec);

    if (!raw) return undefined;

    try {
      const parsed: unknown = JSON.parse(raw);

      if (!this.isConversationSession(parsed) || parsed.userId !== userId) {
        throw new Error('invalid session shape or user mismatch');
      }

      return this.toWorkflow(parsed);
    } catch (error) {
      this.logger.warn(
        `removing invalid chat session for user=${userId}: ${String(error)}`,
      );
      await this.redis.del(key);
      return undefined;
    }
  }

  async set<TData>(
    userId: string,
    session: ConversationSession<TData>,
  ): Promise<void> {
    if (session.userId !== userId) {
      throw new Error('Cannot store a chat session under a different user');
    }

    await this.redis.set(
      this.sessionKey(userId),
      JSON.stringify(this.toWorkflow(session)),
      'EX',
      this.sessionTtlSec,
    );
  }

  async isMuted(userId: string): Promise<boolean> {
    const mode = await this.redis.get(this.muteKey(userId));
    return mode === 'ADMIN' || mode === 'PAUSE';
  }

  /** Returns the active mute and when it lifts on its own; `null` means the bot is answering. */
  async getMuteState(
    userId: string,
  ): Promise<{ mode: 'ADMIN' | 'PAUSE'; expiresAt: Date | null } | null> {
    const key = this.muteKey(userId);
    const [mode, ttlMs] = await Promise.all([
      this.redis.get(key),
      this.redis.pttl(key),
    ]);
    if (mode !== 'ADMIN' && mode !== 'PAUSE') return null;
    return {
      mode,
      expiresAt: ttlMs > 0 ? new Date(Date.now() + ttlMs) : null,
    };
  }

  /**
   * SET EX resets the full TTL on every push; it never accumulates.
   * `ttlSec` defaults to AUTO_MUTE_WHEN_REPLY; a manual pause passes a longer one.
   */
  async mute(
    userId: string,
    mode: 'ADMIN' | 'PAUSE' = 'ADMIN',
    ttlSec: number = this.muteTtlSec,
  ): Promise<void> {
    await this.redis.set(this.muteKey(userId), mode, 'EX', ttlSec);
  }

  /**
   * Mute after an admin reply: ADMIN for AUTO_MUTE_WHEN_REPLY, but a PAUSE in
   * force is kept as it is. Returns false when the PAUSE was kept.
   */
  async holdForAdmin(userId: string): Promise<boolean> {
    const set = await this.redis.eval(
      HOLD_FOR_ADMIN_SCRIPT,
      1,
      this.muteKey(userId),
      String(this.muteTtlSec),
    );
    return set === 1;
  }

  async resume(userId: string): Promise<void> {
    await this.redis.del(this.muteKey(userId));
  }

  /** Hands the request to the channel that owns this user id. */
  async requestAdmin(
    userId: string,
    context?: HandoffContext,
  ): Promise<AdminRequestResult> {
    const handler = this.handoffs.find(userId);
    if (!handler) return 'NO_ROOM';
    return handler.requestAdmin(userId, context);
  }

  async clear(userId: string): Promise<void> {
    await this.redis.del(this.sessionKey(userId));
  }

  private muteKey(userId: string): string {
    return `chat:control:${userId}`;
  }

  private sessionKey(userId: string): string {
    return `${SESSION_KEY_PREFIX}${userId}`;
  }

  /** Drops legacy fields (controlMode, requiAdmin) left in older Redis values. */
  private toWorkflow<TData>(
    session: ConversationSession<TData>,
  ): ConversationSession<TData> {
    const { userId, flow, step, status, data } = session;
    return { userId, flow, step, status, data };
  }

  private positiveInteger(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private isConversationSession(value: unknown): value is ConversationSession {
    if (!value || typeof value !== 'object') return false;

    const session = value as Record<string, unknown>;
    const flows: ConversationFlow[] = [
      'REGISTER',
      'GENERAL_QUESTION',
      'CHECK_STATUS',
      'CONTACT_ADMIN',
    ];
    const statuses: ConversationStatus[] = [
      'ACTIVE',
      'COMPLETED',
      'CANCELLED',
      'EXPIRED',
    ];

    return (
      typeof session.userId === 'string' &&
      flows.includes(session.flow as ConversationFlow) &&
      typeof session.step === 'string' &&
      statuses.includes(session.status as ConversationStatus) &&
      session.data !== null &&
      typeof session.data === 'object' &&
      !Array.isArray(session.data)
    );
  }
}
