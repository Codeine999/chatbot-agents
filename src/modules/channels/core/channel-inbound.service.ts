import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  channelUserId,
  type StoredChannelKind,
} from '../../../shared/channel/channel-kinds';
import type { ChatResponse } from '../../../shared/contracts/chat.types';
import { MessageProcessorService } from '../../conversation/message/message-processor.service';
import type { InboundMessage } from './channel-connector';
import { ChannelConnectorRegistry } from './channel-connector.registry';
import {
  CHANNEL_TURN_LOCK_SEC,
  ChannelStoreAdapter,
} from './channel-store.adapter';
import { ChannelImageArchiveService } from './channel-image-archive.service';
import { ChannelFileArchiveService } from './channel-file-archive.service';
import { messageParts, type InboundPart } from './channel-message-parts';
import { sanitizeText } from './channel-text';
import { ROOM_STATUS } from '../../../shared/inbox/room-status';
import { TurnBurstService } from '../../conversation/burst/turn-burst.service';
import { TurnStandaloneService } from '../../conversation/burst/turn-standalone.service';

/** The room is answering an earlier message; the queue retries with backoff. */
export class ChannelRoomBusyError extends Error {
  constructor() {
    super('channel room busy');
    this.name = 'ChannelRoomBusyError';
  }
}

const MAX_TEXT = 2000;

/**
 * A file, sticker, Like or other attachment the bot cannot read is for staff:
 * stored, and the bot stays silent.
 */
const NO_REPLY: ChatResponse = {
  text: '',
  source: 'SYSTEM',
  contextPolicy: 'EXCLUDE',
};

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

export type InboundContact = Readonly<{ contactId: string }>;

/** What the room preview and chat context call this message. */
const previewText = ({
  image,
  file,
  sticker,
  unsupported,
  text,
}: InboundPart) =>
  image
    ? '[image]'
    : file
      ? '[file]'
      : sticker
        ? '[sticker]'
        : unsupported
          ? '[attachment]'
          : sanitizeText(text).slice(0, MAX_TEXT);

type StoredPart = Readonly<{
  part: InboundPart;
  text: string;
  messageId: string;
  status: string;
}>;

/** A found profile is reread after this long (its picture URL expires). */
const PROFILE_TTL_MS = 12 * 3_600_000;
/** A refused lookup (no permission, deleted user) is not retried on every message. */
const PROFILE_RETRY_MS = 3_600_000;
const MAX_DISPLAY_NAME = 100;

type StoredProfile = {
  checkedAt?: string;
  ok?: boolean;
  pictureUrl?: string;
};

const asRecord = (value: Prisma.JsonValue | null): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

/**
 * Turns one verified platform message into a stored inbound row and runs it
 * through the shared MessageProcessorService, exactly once per
 * (conversation, externalMessageId), one turn per room across instances.
 */
@Injectable()
export class ChannelInboundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly processor: MessageProcessorService,
    private readonly store: ChannelStoreAdapter,
    private readonly connectors: ChannelConnectorRegistry,
    private readonly images: ChannelImageArchiveService,
    private readonly files: ChannelFileArchiveService,
    @Optional() private readonly burst?: TurnBurstService,
    @Optional() private readonly standalone?: TurnStandaloneService,
  ) {}

  /** Whether texts that arrive together are answered together. */
  get grouping(): boolean {
    return this.burst?.enabled === true;
  }

  /** The customer's row; created on first contact. Never trusts a payload company. */
  async contact(
    kind: StoredChannelKind,
    companyId: string,
    message: InboundMessage,
  ): Promise<InboundContact> {
    const row = await this.findOrCreate(kind, companyId, message);
    await this.refreshProfile(kind, message, row);
    return { contactId: row.id };
  }

  private async findOrCreate(
    kind: StoredChannelKind,
    companyId: string,
    message: InboundMessage,
  ) {
    const where = {
      companyId_channel_externalUserId: {
        companyId,
        channel: kind,
        externalUserId: message.externalUserId,
      },
    };
    const select = { id: true, displayName: true, metadata: true } as const;
    try {
      return await this.prisma.channelContact.upsert({
        where,
        // `accountId` is written by the server, used to address replies.
        create: {
          companyId,
          channel: kind,
          externalUserId: message.externalUserId,
          metadata: { accountId: message.accountId },
        },
        update: {},
        select,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return this.prisma.channelContact.findUniqueOrThrow({ where, select });
    }
  }

  /**
   * Keeps the customer's name and picture up to date from the platform. Runs
   * outside any transaction, never throws, and asks the platform at most once
   * per PROFILE_TTL_MS (PROFILE_RETRY_MS after a refusal).
   */
  private async refreshProfile(
    kind: StoredChannelKind,
    message: InboundMessage,
    row: {
      id: string;
      displayName: string | null;
      metadata: Prisma.JsonValue | null;
    },
  ): Promise<void> {
    const connector = this.connectors.find(kind);
    if (!connector?.fetchProfile) return;

    const metadata = asRecord(row.metadata);
    const previous = (metadata.profile ?? {}) as StoredProfile;
    const age = previous.checkedAt
      ? Date.now() - Date.parse(previous.checkedAt)
      : Number.NaN;
    if (age < (previous.ok ? PROFILE_TTL_MS : PROFILE_RETRY_MS)) return;

    try {
      const profile = await connector.fetchProfile({
        accountId: message.accountId,
        externalUserId: message.externalUserId,
      });
      const displayName = sanitizeText(profile?.displayName ?? '').slice(
        0,
        MAX_DISPLAY_NAME,
      );
      await this.prisma.channelContact.update({
        where: { id: row.id },
        data: {
          ...(displayName ? { displayName } : {}),
          metadata: {
            ...metadata,
            profile: {
              checkedAt: new Date().toISOString(),
              ok: Boolean(profile),
              // A refused lookup keeps the last picture; the dashboard falls back to initials if it expired.
              pictureUrl: profile?.pictureUrl ?? previous.pictureUrl,
            },
          },
        },
      });
    } catch {
      // A profile is a nicety; the next message tries again.
    }
  }

  /**
   * A retried job replays the parts already done without answering again.
   * Returns the ms to wait when a grouped part is not due yet. `resume` is
   * false on a run that only came back from such a wait.
   */
  async handle(
    kind: StoredChannelKind,
    companyId: string,
    contact: InboundContact,
    message: InboundMessage,
    resume = true,
  ): Promise<number | void> {
    if (this.burst?.enabled) {
      // To check
      const parts = await this.storeParts(
        kind,
        companyId,
        contact,
        message,
        resume,
      );
      return this.settleParts(
        this.burst,
        kind,
        companyId,
        contact,
        parts,
        resume,
      );
    }
    for (const part of messageParts(message))
      await this.handlePart(kind, companyId, contact, part);
  }

  private async handlePart(
    kind: StoredChannelKind,
    companyId: string,
    contact: InboundContact,
    part: InboundPart,
  ): Promise<void> {
    const text = previewText(part);
    if (!text) return;

    const { id: conversationId, handoffPending } = await this.conversation(
      kind,
      companyId,
      contact.contactId,
    );
    const existing = await this.stored(conversationId, part.externalMessageId);
    // Decided without a reply (muted, empty): a redelivery must not answer it.
    if (existing?.status === 'NO_REPLY') return;
    const messageId = existing?.id ?? randomUUID();

    await this.inRoom(conversationId, messageId, async () => {
      if (!existing) {
        try {
          await this.create(
            { companyId, conversationId, contactId: contact.contactId },
            messageId,
            part,
            text,
          );
        } catch (error) {
          // Another worker stored it between our read and our lock.
          if (isUniqueViolation(error)) throw new ChannelRoomBusyError();
          throw error;
        }
      }

      this.keepMedia(kind, messageId, part);
      // Answered already: this resumes a delivery that has not finished.
      await this.answer(kind, companyId, contact, part, {
        messageId,
        conversationId,
        text,
        handoffPending,
      });
    });
  }

  /**
   * Grouped path, first half: every part is stored and in the burst before any
   * of them waits, so the inbox shows the whole message at once.
   */
  private async storeParts(
    kind: StoredChannelKind,
    companyId: string,
    { contactId }: InboundContact,
    message: InboundMessage,
    resume: boolean,
  ): Promise<StoredPart[]> {
    const parts: StoredPart[] = [];
    const receivedAt = Date.now();
    for (const [index, part] of messageParts(message).entries()) {
      const text = previewText(part);
      if (!text) continue;
      const { id: conversationId } = await this.conversation(
        kind,
        companyId,
        contactId,
      );
      let row = await this.stored(conversationId, part.externalMessageId);
      let created = false;
      if (!row) {
        const id = randomUUID();
        try {
          await this.create(
            { companyId, conversationId, contactId },
            id,
            part,
            text,
          );
          row = { id, status: 'PROCESSING' };
          created = true;
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          row = await this.stored(conversationId, part.externalMessageId);
          if (!row) throw error;
        }
      }
      if (row.status === 'NO_REPLY') continue;
      if (created || resume) this.keepMedia(kind, row.id, part);
      if (row.status === 'PROCESSING') {
        const plain =
          !part.image && !part.file && !part.sticker && !part.unsupported;
        await this.burst!.add({
          key: row.id,
          room: `channel:${conversationId}`,
          sourceId: row.id,
          standalone:
            !plain ||
            (await this.standalone!.isStandalone(
              channelUserId(kind, contactId),
              text,
            )),
          length: text.length,
          sentAt: new Date(message.sentAt || receivedAt),
          // Keeps the parts of one message in order.
          receivedAt: new Date(receivedAt + index),
        });
      }
      parts.push({ part, text, messageId: row.id, status: row.status });
    }
    return parts;
  }

  /** Grouped path, second half: each part in turn, one turn per room. */
  private async settleParts(
    burst: TurnBurstService,
    kind: StoredChannelKind,
    companyId: string,
    contact: InboundContact,
    parts: readonly StoredPart[],
    resume: boolean,
  ): Promise<number | void> {
    for (const { part, text, messageId, status } of parts) {
      const { id: conversationId, handoffPending } = await this.conversation(
        kind,
        companyId,
        contact.contactId,
      );
      const answer = () =>
        this.answer(kind, companyId, contact, part, {
          messageId,
          conversationId,
          text,
          handoffPending,
        });

      if (status === 'ANSWERED') {
        // Only the stored reply is delivered, so the room is not needed. A run
        // back from a wait must not repeat what a sent reply already did.
        if (resume || !(await this.replySent(messageId))) await answer();
        continue;
      }

      const step = await burst.next(messageId);
      if (step.kind === 'WAIT') return step.ms;
      if (step.kind === 'DONE') {
        await this.noReply(messageId);
        continue;
      }
      await burst.run(messageId, step.runner, () =>
        this.inRoom(conversationId, messageId, answer),
      );
    }
  }

  private stored(conversationId: string, externalMessageId: string) {
    return this.prisma.channelMessage.findUnique({
      where: {
        conversationId_externalMessageId: {
          conversationId,
          externalMessageId,
        },
      },
      select: { id: true, status: true },
    });
  }

  private async replySent(messageId: string): Promise<boolean> {
    const reply = await this.prisma.channelMessage.findUnique({
      where: { replyToId: messageId },
      select: { status: true },
    });
    return reply?.status === 'SENT';
  }

  private async noReply(messageId: string): Promise<void> {
    await this.prisma.channelMessage.updateMany({
      where: { id: messageId, status: 'PROCESSING' },
      data: { status: 'NO_REPLY' },
    });
  }

  /** Holds the room's turn lock, which saveReply checks, around `work`. */
  private async inRoom(
    conversationId: string,
    messageId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    const now = new Date();
    const locked = await this.prisma.channelConversation.updateMany({
      where: {
        id: conversationId,
        OR: [{ activeUntil: null }, { activeUntil: { lt: now } }],
      },
      data: {
        activeTurnId: messageId,
        activeUntil: new Date(now.getTime() + CHANNEL_TURN_LOCK_SEC * 1000),
      },
    });
    if (!locked.count) throw new ChannelRoomBusyError();

    try {
      await work();
    } finally {
      await this.prisma.channelConversation
        .updateMany({
          where: { id: conversationId, activeTurnId: messageId },
          data: { activeTurnId: null, activeUntil: null },
        })
        .catch(() => undefined); // the lock also expires on its own
    }
  }

  /**
   * The inbound row and its unread increment commit together, so a
   * redelivered webhook never counts the same message twice.
   */
  private async create(
    {
      companyId,
      conversationId,
      contactId,
    }: { companyId: string; conversationId: string; contactId: string },
    messageId: string,
    { image, file, sticker, unsupported, externalMessageId }: InboundPart,
    text: string,
  ): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.channelMessage.create({
        data: {
          id: messageId,
          companyId,
          conversationId,
          contactId,
          sender: 'USER',
          messageType: image
            ? 'IMAGE'
            : file
              ? 'FILE'
              : sticker
                ? 'STICKER'
                : unsupported
                  ? 'UNSUPPORTED'
                  : 'TEXT',
          // As on LINE, a photo, file or sticker row has no text.
          text: image || file || sticker ? null : text,
          fileName: file?.name,
          externalMessageId,
          status: 'PROCESSING',
          createdAt: now,
        },
      }),
      this.prisma.channelConversation.update({
        where: { id: conversationId },
        data: {
          lastMessage: text.slice(0, 200),
          lastMessageAt: now,
          unreadCount: { increment: 1 },
        },
      }),
      // A customer writing into a finished chat (done) opens it again.
      this.prisma.channelConversation.updateMany({
        where: { id: conversationId, status: ROOM_STATUS.DONE },
        data: { status: ROOM_STATUS.OPEN },
      }),
      this.prisma.channelContact.update({
        where: { id: contactId },
        data: { lastActiveAt: now },
      }),
    ]);
  }

  /**
   * In the background, and also while the pipeline is paused: the inbox needs
   * the photo whether or not the bot runs.
   */
  private keepMedia(
    kind: StoredChannelKind,
    messageId: string,
    { image, file, sticker }: InboundPart,
  ): void {
    if (image) this.images.fetchAndKeep(kind, messageId, image);
    if (sticker) this.images.fetchAndKeep(kind, messageId, sticker);
    if (file) this.files.fetchAndKeep(kind, messageId, file);
  }

  private answer(
    kind: StoredChannelKind,
    companyId: string,
    { contactId }: InboundContact,
    { image, file, sticker, unsupported }: InboundPart,
    turn: {
      messageId: string;
      conversationId: string;
      text: string;
      handoffPending: boolean;
    },
  ): Promise<void> {
    return this.processor.process(
      {
        channel: kind,
        messageId: turn.messageId,
        conversationId: turn.conversationId,
        contactId,
        companyId,
        text: turn.text,
        image: Boolean(image),
        response: file || sticker || unsupported ? NO_REPLY : undefined,
        handoffPending: turn.handoffPending,
      },
      this.store,
      turn.messageId,
    );
  }

  private async conversation(
    kind: StoredChannelKind,
    companyId: string,
    contactId: string,
  ): Promise<{ id: string; handoffPending: boolean }> {
    try {
      const row = await this.prisma.channelConversation.upsert({
        where: { contactId },
        create: {
          companyId,
          channel: kind,
          contactId,
          lastMessage: '',
          lastMessageAt: new Date(),
        },
        update: {},
        select: { id: true, status: true },
      });
      return { id: row.id, handoffPending: row.status === 'waiting_admin' };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const row = await this.prisma.channelConversation.findUniqueOrThrow({
        where: { contactId },
        select: { id: true, status: true },
      });
      return { id: row.id, handoffPending: row.status === 'waiting_admin' };
    }
  }
}
