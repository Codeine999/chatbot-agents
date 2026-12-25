import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { readBurstSettings, type BurstSettings } from './burst-config';
import { firstRunWaitMs, splitRuns } from './burst-policy';

export type BurstMessage = Readonly<{
  /** LINE webhook event id | channelMessages.id */
  key: string;
  /** `line:<lineUserId>` | `channel:<conversationId>` */
  room: string;
  /** LINE message id | channelMessages.id; null for a LINE postback. */
  sourceId: string | null;
  standalone: boolean;
  length: number;
  sentAt: Date;
  receivedAt: Date;
}>;

export type BurstStep =
  | Readonly<{ kind: 'RUN'; runner: string }>
  | Readonly<{ kind: 'WAIT'; ms: number }>
  | Readonly<{ kind: 'DONE' }>;

export type BurstGroup = Readonly<{
  members: readonly Readonly<{ key: string; sourceId: string | null }>[];
  frozenAt: Date;
}>;

/** A turn holds its room this long between heartbeats. */
const ACTIVE_MS = 120_000;
const HEARTBEAT_MS = 30_000;
/** A fixed group's own job gets this long, past the quiet time, to start it. */
const RESERVE_EXTRA_MS = 5_000;
const BUSY_WAIT_MS = 1_500;
/** Not the last of its run: another message's job usually acts first. */
const FOLLOWER_BUSY_WAIT_MS = 3_000;
const FOLLOWER_EXTRA_MS = 250;
const MIN_WAIT_MS = 100;
/** A message still waiting after this long has no live job. */
const STALE_WAITING_MS = 5 * 60_000;
const RETENTION_MS = 3 * 86_400_000;
const PURGE_EVERY_MS = 3_600_000;

const DONE: BurstStep = { kind: 'DONE' };

/**
 * Groups a room's messages into turns and lets one turn at a time run in a
 * room, across instances (`chatTurnMessages`). Callers must keep a live queue
 * job for every message whose row is still waiting.
 */
@Injectable()
export class TurnBurstService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TurnBurstService.name);
  private readonly settings: BurstSettings;
  private readonly maxChars: number;
  private purgeTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.settings = readBurstSettings(config);
    this.maxChars = Number(config.get('AI_MAX_MESSAGE_LENGTH') ?? 1000);
  }

  get enabled(): boolean {
    return this.settings.enabled;
  }

  onModuleInit() {
    if (!this.enabled) return;
    this.purgeTimer = setInterval(() => void this.purge(), PURGE_EVERY_MS);
    this.purgeTimer.unref();
  }

  onModuleDestroy() {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
  }

  /** Stored once: a redelivery or retry keeps the first row. */
  async add(message: BurstMessage): Promise<void> {
    await this.prisma.chatTurnMessage.createMany({
      data: [message],
      skipDuplicates: true,
    });
  }

  /** What the job of message `key` does now. */
  async next(key: string): Promise<BurstStep> {
    try {
      return await this.step(key);
    } catch (error) {
      // The job simply asks again.
      this.logger.warn(`Burst step: ${String(error)}`);
      return { kind: 'WAIT', ms: BUSY_WAIT_MS };
    }
  }

  private async step(key: string): Promise<BurstStep> {
    const known = await this.prisma.chatTurnMessage.findUnique({
      where: { key },
      select: { room: true },
    });
    if (!known) return DONE;
    const { room } = known;

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`chat-turn:${room}`}, 0))`;
      const own = await tx.chatTurnMessage.findUnique({ where: { key } });
      if (!own) return DONE;
      if (own.leaderKey && own.leaderKey !== key) return DONE;

      const now = Date.now();
      const active = await tx.chatTurnMessage.findMany({
        where: { room, activeUntil: { gt: new Date(now) } },
        select: { key: true, runner: true },
      });
      // A reservation for this very message is what it takes over.
      const busy = active.some((row) => row.key !== key || row.runner !== null);

      if (own.leaderKey) {
        return busy
          ? { kind: 'WAIT', ms: BUSY_WAIT_MS }
          : this.take(tx, key, now);
      }

      const waiting = await tx.chatTurnMessage.findMany({
        where: {
          room,
          leaderKey: null,
          OR: [
            { receivedAt: { gte: new Date(now - STALE_WAITING_MS) } },
            { key },
          ],
        },
        orderBy: [{ sentAt: 'asc' }, { receivedAt: 'asc' }, { key: 'asc' }],
      });
      const runs = splitRuns(waiting, this.maxChars);
      const mine = runs.find((run) => run.some((row) => row.key === key))!;
      const busyWait =
        mine[mine.length - 1].key === key
          ? BUSY_WAIT_MS
          : FOLLOWER_BUSY_WAIT_MS;
      if (busy) return { kind: 'WAIT', ms: busyWait };

      const first = runs[0];
      const leader = first[first.length - 1];
      const waitMs = firstRunWaitMs(first, runs.length > 1, this.settings, now);
      if (waitMs > 0) {
        const extra = leader.key === key ? 0 : FOLLOWER_EXTRA_MS;
        return { kind: 'WAIT', ms: Math.max(MIN_WAIT_MS, waitMs + extra) };
      }

      await tx.chatTurnMessage.updateMany({
        where: { key: { in: first.map((row) => row.key) }, leaderKey: null },
        data: { leaderKey: leader.key },
      });
      await tx.chatTurnMessage.update({
        where: { key: leader.key },
        data: { frozenAt: new Date(now) },
      });
      if (leader.key === key) return this.take(tx, key, now);

      await tx.chatTurnMessage.update({
        where: { key: leader.key },
        data: {
          activeUntil: new Date(now + this.settings.quietMs + RESERVE_EXTRA_MS),
          runner: null,
        },
      });
      return mine === first ? DONE : { kind: 'WAIT', ms: busyWait };
    });
  }

  /** Runs the turn `next` gave out, keeping the room until it ends. */
  async run<T>(
    key: string,
    runner: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const where = { key, runner };
    const heartbeat = setInterval(() => {
      void this.prisma.chatTurnMessage
        .updateMany({
          where,
          data: { activeUntil: new Date(Date.now() + ACTIVE_MS) },
        })
        .catch((error: unknown) =>
          this.logger.error(`Turn heartbeat: ${String(error)}`),
        );
    }, HEARTBEAT_MS);
    heartbeat.unref();
    try {
      return await work();
    } finally {
      clearInterval(heartbeat);
      // The room also frees itself when the lease runs out.
      await this.prisma.chatTurnMessage
        .updateMany({ where, data: { activeUntil: null, runner: null } })
        .catch((error: unknown) =>
          this.logger.warn(`Turn release: ${String(error)}`),
        );
    }
  }

  /** The messages one turn answers, in order. Null when not grouped. */
  async group(leaderKey: string): Promise<BurstGroup | null> {
    if (!this.enabled) return null;
    const rows = await this.prisma.chatTurnMessage.findMany({
      where: { leaderKey },
      orderBy: [{ sentAt: 'asc' }, { receivedAt: 'asc' }, { key: 'asc' }],
      select: { key: true, sourceId: true, frozenAt: true },
    });
    const frozenAt = rows.find((row) => row.key === leaderKey)?.frozenAt;
    if (!frozenAt) return null;
    return {
      members: rows.map(({ key, sourceId }) => ({ key, sourceId })),
      frozenAt,
    };
  }

  private async take(
    tx: Prisma.TransactionClient,
    key: string,
    now: number,
  ): Promise<BurstStep> {
    const runner = randomUUID();
    await tx.chatTurnMessage.update({
      where: { key },
      data: { runner, activeUntil: new Date(now + ACTIVE_MS) },
    });
    return { kind: 'RUN', runner };
  }

  private async purge(): Promise<void> {
    try {
      await this.prisma.chatTurnMessage.deleteMany({
        where: { receivedAt: { lt: new Date(Date.now() - RETENTION_MS) } },
      });
    } catch (error) {
      this.logger.warn(`Burst purge: ${String(error)}`);
    }
  }
}
