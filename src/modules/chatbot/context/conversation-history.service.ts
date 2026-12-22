import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CHANNEL_KINDS,
  type ChatChannelKind,
} from '../../../shared/channel/channel-kinds';
import { redactBotReply, redactPii } from '../../../utils/text.utils';

/** Who wrote a stored message, as a prompt names them. */
export type ConversationSpeaker = 'customer' | 'bot' | 'admin';

export type ConversationLine = Readonly<{
  speaker: ConversationSpeaker;
  /** Redacted text, or a placeholder such as `[ส่งรูปภาพ]` for a photo. */
  text: string;
  at: number;
}>;

/** Rows read per lookup, the current message included. */
const FETCH_ROWS = 10;
/** Lines handed to a prompt. */
const MAX_LINES = 8;
/** Older messages belong to another visit. */
const WINDOW_MS = 6 * 60 * 60 * 1000;
const MAX_LINE_CHARACTERS = 500;
/** How far back the current LINE message is looked for; retries take minutes. */
const ANCHOR_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** How far back and how many lines a caller wants; defaults suit clarify. */
export type HistoryLimits = Readonly<{
  /** Window measured from the current message's row, not from the clock. */
  windowMs?: number;
  /** Rows at or before this time (epoch ms) belong to a context that was cleared. */
  since?: number;
  maxLines?: number;
}>;

export type StoredRow = Readonly<{
  id: string;
  sender: 'USER' | 'ADMIN' | 'AI' | 'SYSTEM';
  messageType: string;
  text: string | null;
  createdAt: Date;
  /** Outbound row that never reached the customer (channel status ≠ SENT). */
  undelivered?: boolean;
  /** Bot reply of the LINE registration flow: older rows hold the form. */
  registration?: boolean;
}>;

type Anchor = Readonly<{ id: string; createdAt: Date }>;

const PLACEHOLDERS: Readonly<Record<string, string>> = {
  IMAGE: '[ส่งรูปภาพ]',
  FILE: '[ส่งไฟล์เอกสาร]',
  STICKER: '[ส่งสติกเกอร์]',
};

/**
 * The room's recent messages from the database, the record the inbox shows.
 *
 * The Redis chat context keeps three answered turns and is cleared on every
 * handoff and photo, which is exactly when a customer writes "อันนี้". This
 * history also holds photos, admin replies and handoff notices.
 *
 * It ends just before the row of the message being answered, found by id
 * from the turn id (never by its text: a customer may send the same words
 * twice). The window is measured from that row, so a retried turn reads the
 * same history and keeps its billing key.
 */
@Injectable()
export class ConversationHistoryService {
  private readonly logger = new Logger(ConversationHistoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Oldest first. Empty when there is no room, the current message cannot be
   * found, or the read fails: history is optional and the caller falls back
   * to the Redis context.
   */
  async recent(
    params: {
      channel?: ChatChannelKind;
      conversationId?: string;
      turnId?: string;
    } & HistoryLimits,
  ): Promise<ConversationLine[]> {
    const { conversationId, turnId } = params;
    if (!conversationId || !turnId) return [];
    const channel = params.channel ?? 'LINE';
    const limits: HistoryLimits = {
      windowMs: params.windowMs,
      since: params.since,
      maxLines: params.maxLines,
    };

    try {
      const line = CHANNEL_KINDS[channel].store === 'line';
      const anchor = line
        ? await this.lineAnchor(conversationId, turnId)
        : await this.channelAnchor(channel, conversationId, turnId);
      if (!anchor) return [];
      const rows = line
        ? await this.lineRows(conversationId, anchor, limits)
        : await this.channelRows(conversationId, anchor, limits);
      return historyBefore(rows, anchor.id, limits);
    } catch (error) {
      this.logger.warn(
        `failed to read history for conversation=${conversationId}: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      return [];
    }
  }

  /** A LINE turn id is the webhook event id, kept in the stored raw event. */
  private lineAnchor(
    conversationId: string,
    turnId: string,
  ): Promise<Anchor | null> {
    return this.prisma.lineChatHistory.findFirst({
      where: {
        conversationId,
        sender: 'USER',
        source: 'LIVE',
        createdAt: { gte: new Date(Date.now() - ANCHOR_LOOKBACK_MS) },
        rawEvent: { path: ['webhookEventId'], equals: turnId },
      },
      select: { id: true, createdAt: true },
    });
  }

  /** A channel turn id is the channel prefix and the inbound message id. */
  private async channelAnchor(
    channel: ChatChannelKind,
    conversationId: string,
    turnId: string,
  ): Promise<Anchor | null> {
    const prefix = CHANNEL_KINDS[channel].userIdPrefix;
    const id = turnId.slice(prefix.length);
    if (!turnId.startsWith(prefix) || !UUID.test(id)) return null;
    return this.prisma.channelMessage.findFirst({
      where: { id, conversationId, sender: 'USER' },
      select: { id: true, createdAt: true },
    });
  }

  private async lineRows(
    conversationId: string,
    anchor: Anchor,
    limits: HistoryLimits,
  ): Promise<StoredRow[]> {
    const rows = await this.prisma.lineChatHistory.findMany({
      where: {
        conversationId,
        source: 'LIVE',
        createdAt: {
          gte: new Date(windowStart(anchor, limits)),
          lte: anchor.createdAt,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FETCH_ROWS,
      select: {
        id: true,
        sender: true,
        messageType: true,
        text: true,
        createdAt: true,
        deliveryId: true,
      },
    });

    const deliveryIds = rows.flatMap((row) =>
      row.sender !== 'USER' && row.deliveryId ? [row.deliveryId] : [],
    );
    const registration = new Set(
      deliveryIds.length === 0
        ? []
        : (
            await this.prisma.lineDelivery.findMany({
              where: { id: { in: deliveryIds } },
              select: { id: true, context: true },
            })
          )
            .filter((delivery) => sourceOf(delivery.context) === 'REGISTRATION')
            .map((delivery) => delivery.id),
    );

    return rows.map(({ deliveryId, ...row }) => ({
      ...row,
      registration: deliveryId !== null && registration.has(deliveryId),
    }));
  }

  private async channelRows(
    conversationId: string,
    anchor: Anchor,
    limits: HistoryLimits,
  ): Promise<StoredRow[]> {
    const rows = await this.prisma.channelMessage.findMany({
      where: {
        conversationId,
        createdAt: {
          gte: new Date(windowStart(anchor, limits)),
          lte: anchor.createdAt,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FETCH_ROWS,
      select: {
        id: true,
        sender: true,
        messageType: true,
        text: true,
        createdAt: true,
        status: true,
      },
    });
    return rows.map(({ status, ...row }) => ({
      ...row,
      undelivered: row.sender !== 'USER' && status !== 'SENT',
    }));
  }
}

/**
 * Newest-first rows → the lines before the current message, oldest first.
 * Pure, so the cut-off and the window can be tested without a database.
 */
export function historyBefore(
  newestFirst: readonly StoredRow[],
  anchorId: string,
  limits: HistoryLimits = {},
): ConversationLine[] {
  const index = newestFirst.findIndex((row) => row.id === anchorId);
  if (index < 0) return [];
  const anchorAt = newestFirst[index].createdAt.getTime();
  const windowMs = limits.windowMs ?? WINDOW_MS;
  const maxLines = limits.maxLines ?? MAX_LINES;

  const kept: StoredRow[] = [];
  for (const row of newestFirst.slice(index + 1)) {
    if (kept.length >= maxLines) break;
    if (anchorAt - row.createdAt.getTime() > windowMs) break;
    if (limits.since !== undefined && row.createdAt.getTime() <= limits.since) {
      break;
    }
    if (row.registration) break;
    if (row.undelivered || textOf(row) === undefined) continue;
    kept.push(row);
  }

  // A number the customer typed and the bot echoed is theirs, not the shop's.
  const customerText = kept
    .filter((row) => row.sender === 'USER')
    .map((row) => row.text ?? '')
    .join('\n');
  return kept.map((row) => toLine(row, customerText)).reverse();
}

/** Earliest row time a query needs: the window, or just after a context reset. */
function windowStart(anchor: Anchor, limits: HistoryLimits): number {
  const fromWindow =
    anchor.createdAt.getTime() - (limits.windowMs ?? WINDOW_MS);
  return limits.since === undefined
    ? fromWindow
    : Math.max(fromWindow, limits.since + 1);
}

function textOf(row: StoredRow): string | undefined {
  return row.text?.trim() || PLACEHOLDERS[row.messageType.toUpperCase()];
}

function toLine(row: StoredRow, customerText: string): ConversationLine {
  const speaker: ConversationSpeaker =
    row.sender === 'USER'
      ? 'customer'
      : row.sender === 'ADMIN'
        ? 'admin'
        : 'bot';
  const raw = row.text?.trim();
  const text = raw
    ? speaker === 'bot'
      ? redactBotReply(raw, customerText)
      : redactPii(raw)
    : (textOf(row) ?? '');
  return {
    speaker,
    text: Array.from(text).slice(0, MAX_LINE_CHARACTERS).join(''),
    at: row.createdAt.getTime(),
  };
}

function sourceOf(context: unknown): unknown {
  if (!context || typeof context !== 'object') return undefined;
  const response = (context as { response?: unknown }).response;
  return response && typeof response === 'object'
    ? (response as { source?: unknown }).source
    : undefined;
}
