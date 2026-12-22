import { createHash, randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma/client';
import type { ChannelMessage } from '../../../../generated/prisma/client';
import { FileStorageService } from '../../../../infra/storage/file-storage.service';
import { PrismaService } from '../../../../prisma/prisma.service';
import { loadAdminNames } from '../../../../shared/inbox/admin-sender';
import {
  channelUserId,
  type StoredChannelKind,
} from '../../../../shared/channel/channel-kinds';
import type { AuthenticatedAdmin } from '../../../../shared/guards/admin-auth.types';
import {
  afterRoom,
  INBOX_ROOM_ORDER,
  inboxRoomOrder,
  isPagedInboxQuery,
  messageKeyset,
  pageInboxRooms,
  roomStatusWhere,
  toInboxRoomCounts,
  type InboxRoomFilter,
  type ListInboxConversationsQuery,
} from '../../../../shared/inbox/inbox-page';
import {
  ROOM_STATUS,
  type UpdateRoomStatusDto,
} from '../../../../shared/inbox/room-status';
import { LoadContextService } from '../../../chatbot/context/load-context.service';
import { TurnMetaStore } from '../../../chatbot/state/turn-meta.store';
import { CommerceScopeService } from '../../../commerce/commerce-scope.service';
import { UserSessionService } from '../../../session/user-session.service';
import { ChannelConnectorRegistry } from '../channel-connector.registry';
import { ADMIN_REPLY_METADATA } from '../channel-message.metadata';
import {
  ChannelDeliveryError,
  ChannelOutboundService,
} from '../channel-outbound.service';
import { sanitizeText } from '../channel-text';
import {
  AdminImageUploadService,
  type AdminImageUpload,
} from '../../media/admin-image-upload.service';
import type {
  ListChannelMessagesQueryDto,
  SendChannelAdminMessageDto,
} from './channel-inbox.dto';

/** An admin pause lasts until resume, at most a week. */
export const CHANNEL_PAUSE_BOT_SEC = 7 * 86_400;

/** Newest rooms only; older App rooms are purged after the retention window anyway. */
const LIST_LIMIT = 200;

/** Newest message only: its type is what the room list previews. */
const ROOM_INCLUDE = {
  contact: { select: { id: true, displayName: true, metadata: true } },
  messages: {
    select: { messageType: true },
    orderBy: [
      { createdAt: 'desc' },
      { id: 'desc' },
    ] as Prisma.ChannelMessageOrderByWithRelationInput[],
    take: 1,
  },
} as const;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/**
 * Back-office view of channel* rooms (App, Facebook, ...). Shapes follow the
 * LINE inbox (LineConversation / LineChatHistory) so the dashboard can reuse
 * its code; every query is scoped to the admin's company and one channel.
 */
@Injectable()
export class ChannelInboxService {
  private readonly logger = new Logger(ChannelInboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: CommerceScopeService,
    private readonly sessions: UserSessionService,
    private readonly context: LoadContextService,
    private readonly connectors: ChannelConnectorRegistry,
    private readonly outbound: ChannelOutboundService,
    private readonly storage: FileStorageService,
    private readonly images: AdminImageUploadService,
    @Optional() private readonly turnMeta?: TurnMetaStore,
  ) {}

  /**
   * Same order as the LINE inbox: rooms waiting for an admin first, then
   * newest. Any query parameter returns one `{ items, nextCursor }` page;
   * without any, the legacy array of the newest rooms is kept.
   */
  async listConversations(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    query: ListInboxConversationsQuery = {},
  ) {
    const { companyId } = await this.scopes.forAdmin(admin);

    if (isPagedInboxQuery(query)) {
      const page = await pageInboxRooms(query, (waiting, after, take) =>
        this.findInboxRooms(companyId, channel, query, waiting, after, take),
      );
      return { ...page, items: await this.toInboxItems(channel, page.items) };
    }

    const rows = await this.prisma.channelConversation.findMany({
      where: this.roomScope(companyId, channel),
      orderBy: INBOX_ROOM_ORDER,
      take: LIST_LIMIT,
      include: ROOM_INCLUDE,
    });
    const view = await this.toInboxItems(channel, rows);
    return [
      ...view.filter((row) => row.status === 'waiting_admin'),
      ...view.filter((row) => row.status !== 'waiting_admin'),
    ];
  }

  /**
   * One group (waiting or not) of the company's rooms past the keyset, in
   * inbox order. The search matches the contact's name or the last message.
   */
  findInboxRooms(
    companyId: string,
    channel: StoredChannelKind,
    filter: InboxRoomFilter,
    waiting: boolean | undefined,
    after: { lastMessageAt: Date; id: string } | undefined,
    take: number,
  ) {
    return this.prisma.channelConversation.findMany({
      where: {
        AND: [
          this.roomScope(companyId, channel),
          roomStatusWhere(waiting, filter.status),
          filter.unread ? { unreadCount: { gt: 0 } } : {},
          filter.q
            ? {
                OR: [
                  {
                    contact: {
                      displayName: { contains: filter.q, mode: 'insensitive' },
                    },
                  },
                  { lastMessage: { contains: filter.q, mode: 'insensitive' } },
                ],
              }
            : {},
          afterRoom(after, filter.order),
        ],
      },
      orderBy: inboxRoomOrder(filter.order),
      take,
      include: ROOM_INCLUDE,
    });
  }

  findInboxRoom(
    companyId: string,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    return this.prisma.channelConversation.findFirst({
      where: { ...this.roomScope(companyId, channel), id: conversationId },
      include: ROOM_INCLUDE,
    });
  }

  /** Totals for the inbox tabs; independent of the loaded page. */
  async countInboxRooms(companyId: string, channel: StoredChannelKind) {
    const scope = this.roomScope(companyId, channel);
    const [byStatus, unread] = await Promise.all([
      this.prisma.channelConversation.groupBy({
        by: ['status'],
        where: scope,
        _count: { _all: true },
      }),
      this.prisma.channelConversation.count({
        where: { ...scope, unreadCount: { gt: 0 } },
      }),
    ]);
    return toInboxRoomCounts(byStatus, unread);
  }

  /** Clears the unread badge once an admin has the room open. */
  async markConversationRead(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    await this.prisma.channelConversation.updateMany({
      where: {
        id: conversation.id,
        companyId: conversation.companyId,
        unreadCount: { gt: 0 },
      },
      data: { unreadCount: 0 },
    });
    return { id: conversation.id, unreadCount: 0 };
  }

  private roomScope(companyId: string, channel: StoredChannelKind) {
    return {
      companyId,
      channel,
      // A room exists from the first message attempt; hide it until a
      // message is actually stored.
      lastMessage: { not: '' },
    };
  }

  /**
   * Mute lives in Redis and is the only source of truth for the bot mode, so
   * the list carries it (like the LINE inbox) to keep every admin's view in
   * sync and to survive a reload.
   */
  toInboxItems(
    channel: StoredChannelKind,
    rows: Parameters<ChannelInboxService['roomItem']>[0][],
  ) {
    return Promise.all(
      rows.map(async (row) => {
        const mute = await this.sessions.getMuteState(
          channelUserId(channel, row.contactId),
        );
        return {
          ...this.roomItem(row),
          botMode: mute
            ? mute.mode === 'ADMIN'
              ? ('admin' as const)
              : ('paused' as const)
            : ('auto' as const),
          botMuteUntil: mute?.expiresAt?.toISOString() ?? null,
        };
      }),
    );
  }

  private roomItem(
    row: Prisma.ChannelConversationGetPayload<{
      include: {
        contact: { select: { id: true; displayName: true; metadata: true } };
        messages: { select: { messageType: true } };
      };
    }>,
  ) {
    return {
      id: row.id,
      channel: row.channel,
      status: row.status,
      lastMessage: row.lastMessage,
      // Raw stored type (TEXT, IMAGE, UNSUPPORTED, ...); the dashboard decides how to show it.
      lastMessageType: row.messages[0]?.messageType ?? 'TEXT',
      lastMessageAt: row.lastMessageAt,
      unreadCount: row.unreadCount,
      createdAt: row.createdAt,
      contact: {
        ...row.contact,
        pictureUrl: profilePicture(row.contact.metadata),
      },
    };
  }

  async getMessages(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
    query: ListChannelMessagesQueryDto,
  ) {
    if (query.before && query.after)
      throw new BadRequestException('Use either before or after, not both');
    const before = this.parseDate(query.before, 'before');
    const after = this.parseDate(query.after, 'after');
    const limit = query.limit ?? (after ? 100 : 30);
    await this.requireConversation(admin, channel, conversationId);
    const keyset = messageKeyset(before, query.beforeId, after, query.afterId);

    if (after) {
      const rows = await this.prisma.channelMessage.findMany({
        where: { conversationId, ...keyset },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
      return this.historyItems(rows);
    }
    const rows = await this.prisma.channelMessage.findMany({
      where: { conversationId, ...keyset },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return this.historyItems(rows.reverse());
  }

  /** History rows for the dashboard: sender name added, media URLs signed. */
  private async historyItems(rows: ChannelMessage[]) {
    const names = await loadAdminNames(this.prisma, rows);
    return this.withMediaUrls(rows.map((row) => this.historyItem(row, names)));
  }

  /**
   * As in the LINE inbox: `mediaUrl` is stored as a storage reference and the
   * dashboard gets a URL it can open. A file that cannot be signed is shown as
   * missing rather than failing the whole page.
   */
  private withMediaUrls<
    T extends { mediaUrl: string | null; fileName?: string | null },
  >(messages: T[]): Promise<T[]> {
    return Promise.all(
      messages.map(async (message) => {
        if (!message.mediaUrl) return message;
        // A file is linked as a download under its own name.
        const signed = message.fileName
          ? this.storage.url(message.mediaUrl, message.fileName)
          : this.storage.url(message.mediaUrl);
        const mediaUrl = await signed.catch(() => null);
        return { ...message, mediaUrl };
      }),
    );
  }

  /**
   * An admin reply. Safe to repeat with the same clientRequestId. On a push
   * channel (Facebook) it is sent through the connector; only once the
   * platform accepted it is the bot muted and a waiting room set back to
   * open, like a LINE admin reply. On App it is stored and read by polling.
   */
  async sendAdminMessage(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
    body: SendChannelAdminMessageDto,
  ) {
    const text = sanitizeText(body.text);
    if (!text) throw new BadRequestException('Message is empty');
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    const pushed = Boolean(this.connectors.find(channel));

    const clientMessageId = this.adminClientMessageId(
      admin.id,
      body.clientRequestId,
    );

    let message = await this.findAdminMessage(conversationId, clientMessageId);
    if (!message) {
      try {
        message = await this.prisma.$transaction(async (tx) => {
          const created = await tx.channelMessage.create({
            data: {
              companyId: conversation.companyId,
              conversationId,
              contactId: conversation.contactId,
              sender: 'ADMIN',
              text,
              status: pushed ? 'PENDING' : 'SENT',
              clientMessageId,
              sentByAdminId: admin.id,
              metadata: ADMIN_REPLY_METADATA,
            },
          });
          await tx.channelConversation.update({
            where: { id: conversationId },
            data: {
              lastMessage: text.slice(0, 200),
              lastMessageAt: created.createdAt,
            },
          });
          return created;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        message = await this.findAdminMessage(conversationId, clientMessageId);
      }
    }
    if (!message) throw new NotFoundException('Message not found');
    if (message.text !== text)
      throw new BadRequestException(
        'clientRequestId was already used for different text',
      );
    return this.deliverAdminMessage(channel, conversation, message, pushed);
  }

  /**
   * An admin photo, sent like an admin text (same retries, mute and
   * waiting_admin handling). Only channels whose connector can send photos
   * take one: the App chat has no way to show it to the customer. Repeating a
   * clientRequestId resends the stored photo instead of uploading another.
   */
  async sendAdminImage(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
    upload: AdminImageUpload,
  ) {
    if (!this.connectors.find(channel)?.sendImage)
      throw new BadRequestException(
        `Sending images is not supported on ${channel}`,
      );
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    const clientMessageId = this.adminClientMessageId(
      admin.id,
      upload.clientRequestId,
    );

    let message = await this.findAdminMessage(conversationId, clientMessageId);
    if (!message) {
      const image = await this.images.store(upload.bytes, { preview: false });
      try {
        message = await this.prisma.$transaction(async (tx) => {
          const created = await tx.channelMessage.create({
            data: {
              companyId: conversation.companyId,
              conversationId,
              contactId: conversation.contactId,
              sender: 'ADMIN',
              messageType: 'IMAGE',
              mediaUrl: image.original,
              status: 'PENDING',
              clientMessageId,
              sentByAdminId: admin.id,
              metadata: ADMIN_REPLY_METADATA,
            },
          });
          await tx.channelConversation.update({
            where: { id: conversationId },
            // Same preview as a customer's photo on LINE.
            data: { lastMessage: '[image]', lastMessageAt: created.createdAt },
          });
          return created;
        });
      } catch (error) {
        await this.images.remove([image.original]);
        if (!isUniqueViolation(error)) throw error;
        message = await this.findAdminMessage(conversationId, clientMessageId);
      }
    }
    if (!message) throw new NotFoundException('Message not found');
    if (message.messageType !== 'IMAGE')
      throw new BadRequestException(
        'clientRequestId was already used for a text message',
      );
    return this.deliverAdminMessage(channel, conversation, message, true);
  }

  private adminClientMessageId(adminId: string, clientRequestId?: string) {
    // Scoped per admin so two admins cannot collide on one clientRequestId.
    return `admin:${createHash('sha256')
      .update(`${adminId}|${clientRequestId ?? randomUUID()}`)
      .digest('hex')
      .slice(0, 40)}`;
  }

  /** Pushes a stored admin message, then hands the room to the admin. */
  private async deliverAdminMessage(
    channel: StoredChannelKind,
    conversation: { id: string; contactId: string },
    stored: ChannelMessage,
    pushed: boolean,
  ) {
    const conversationId = conversation.id;
    let message = stored;
    if (pushed && message.status !== 'SENT') {
      const state = await this.push(message.id);
      message = await this.prisma.channelMessage.findUniqueOrThrow({
        where: { id: message.id },
      });
      if (state === 'FAILED')
        throw new BadGatewayException(
          `Message was not delivered (${message.lastError ?? 'FAILED'})`,
        );
      // BUSY: another request is sending it; report it as pending.
      if (state !== 'SENT') return this.adminReply(message);
    }

    // waiting_admin is the request queue; a delivered reply answers it.
    await this.prisma.channelConversation.updateMany({
      where: { id: conversationId, status: 'waiting_admin' },
      data: { status: 'open' },
    });
    // Also on a repeat: the first attempt may have stored the message and then
    // failed to mute.
    try {
      await this.sessions.holdForAdmin(
        channelUserId(channel, conversation.contactId),
      );
    } catch (error) {
      this.logger.warn(
        `mute after admin reply failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
    // The platform accepted the reply, so this admin is now the one talking.
    await this.turnMeta?.markAdmin(conversationId);
    return this.adminReply(message);
  }

  private async adminReply(message: ChannelMessage) {
    return (await this.historyItems([message]))[0];
  }

  /** Stops the bot answering this customer until resume; admins can still reply. */
  async pauseBot(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    await this.sessions.mute(
      channelUserId(channel, conversation.contactId),
      'PAUSE',
      CHANNEL_PAUSE_BOT_SEC,
    );
    return { botMode: 'paused' as const };
  }

  /**
   * As after an admin reply: bot quiet for AUTO_MUTE_WHEN_REPLY, then automatic
   * again, and an open admin request (waiting_admin) is closed.
   */
  async holdBotForAdmin(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    const userId = channelUserId(channel, conversation.contactId);
    await this.sessions.mute(userId, 'ADMIN');
    await this.prisma.channelConversation.updateMany({
      where: { id: conversation.id, status: 'waiting_admin' },
      data: { status: 'open' },
    });
    const mute = await this.sessions.getMuteState(userId);
    return {
      status: 'open' as const,
      botMode: 'admin' as const,
      botMuteUntil: mute?.expiresAt?.toISOString() ?? null,
    };
  }

  /**
   * Admin sets the room status by hand (`open` / `done`). `done` only marks
   * the chat finished: the bot keeps answering, a customer message makes it
   * open again and an admin request makes it waiting_admin.
   */
  async setConversationStatus(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
    { status }: UpdateRoomStatusDto,
  ) {
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    await this.prisma.channelConversation.update({
      where: { id: conversation.id },
      data: { status },
    });
    return { id: conversation.id, status };
  }

  async resumeBot(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    const conversation = await this.requireConversation(
      admin,
      channel,
      conversationId,
    );
    await this.sessions.resume(channelUserId(channel, conversation.contactId));
    // Ends an admin request; a finished chat (done) stays finished.
    await this.prisma.channelConversation.updateMany({
      where: { id: conversationId, status: { not: ROOM_STATUS.DONE } },
      data: { status: 'open' },
    });
    await this.context.clear(conversationId);
    await this.turnMeta?.clear(conversationId);
    // After the clear: the reset time must outlive it.
    await this.turnMeta?.markContextReset(conversationId);
    // resume-bot leaves `done` as it is, so report what is stored now.
    const room = await this.prisma.channelConversation.findUnique({
      where: { id: conversationId },
      select: { status: true },
    });
    return { status: room?.status ?? ROOM_STATUS.OPEN };
  }

  /** A retryable platform failure is reported as 503; the admin retries the same request. */
  private async push(messageId: string) {
    try {
      return await this.outbound.deliver(messageId, { retryFailed: true });
    } catch (error) {
      if (error instanceof ChannelDeliveryError)
        throw new ServiceUnavailableException(
          'The platform did not accept the message; try again',
        );
      throw error;
    }
  }

  private async requireConversation(
    admin: AuthenticatedAdmin,
    channel: StoredChannelKind,
    conversationId: string,
  ) {
    const { companyId } = await this.scopes.forAdmin(admin);
    const conversation = await this.prisma.channelConversation.findFirst({
      where: { id: conversationId, companyId, channel },
      select: { id: true, companyId: true, contactId: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  private findAdminMessage(conversationId: string, clientMessageId: string) {
    return this.prisma.channelMessage.findUnique({
      where: {
        conversationId_clientMessageId: { conversationId, clientMessageId },
      },
    });
  }

  /** Same field names as LineChatHistory; internal bookkeeping stays out. */
  private historyItem(row: ChannelMessage, adminNames: Map<string, string>) {
    return {
      id: row.id,
      conversationId: row.conversationId,
      sender: row.sender,
      sentByAdminId: row.sentByAdminId,
      sentByAdminName: row.sentByAdminId
        ? (adminNames.get(row.sentByAdminId) ?? null)
        : null,
      messageType: row.messageType,
      text: row.text,
      mediaUrl: row.mediaUrl,
      fileName: row.fileName,
      fileSize: row.fileSize,
      sentStatus: sentStatus(row),
      metadata: row.metadata,
      createdAt: row.createdAt,
    };
  }

  private parseDate(value: string | undefined, name: string): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime()))
      throw new BadRequestException(`Invalid ${name} date`);
    return date;
  }
}

/** The customer's picture kept by the inbound profile refresh, https only. */
function profilePicture(metadata: Prisma.JsonValue | null): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return null;
  const profile = (metadata as { profile?: { pictureUrl?: unknown } }).profile;
  const url = profile?.pictureUrl;
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

function sentStatus(row: Pick<ChannelMessage, 'sender' | 'status'>) {
  if (row.sender === 'USER') return 'received';
  if (row.status === 'FAILED') return 'failed';
  return row.status === 'PENDING' || row.status === 'SENDING'
    ? 'pending'
    : 'sent';
}
