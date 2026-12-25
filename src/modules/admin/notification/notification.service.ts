import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { ConversationSession } from '../../session/types/session.types';
import { NotificationGateway } from './notification.gateway';
import type { HandoffContext } from '../../session/channel-handoff.registry';
import { redactPii } from '../../../utils/text.utils';
import {
  parseNotificationMetadata,
  toAdminNotification,
  type AdminNotification,
  type NotificationMetadata,
} from './types/notification.type';

export type {
  AdminNotification,
  NotificationMetadata,
} from './types/notification.type';

const MAX_QUESTIONS = 10;
const MAX_QUESTION_CHARACTERS = 500;

type QuestionEntry = NonNullable<NotificationMetadata['questions']>[number];

/** The last few questions with this one added, redacted and capped. */
function contextMetadata(
  earlier: readonly QuestionEntry[],
  context: HandoffContext,
) {
  const clip = (value: string) =>
    Array.from(redactPii(value)).slice(0, MAX_QUESTION_CHARACTERS).join('');
  const entry = {
    ...context,
    question: clip(context.question),
    ...(context.summary ? { summary: clip(context.summary) } : {}),
  };
  return { questions: [...earlier, entry].slice(-MAX_QUESTIONS) };
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationGateway: NotificationGateway,
  ) {}

  async notifyAdminRequired(
    session: Pick<ConversationSession, 'userId' | 'flow' | 'step' | 'status'>,
    context?: HandoffContext,
  ): Promise<void> {
    const { userId } = session;
    this.logger.debug(
      `notify admin: userId=${userId} flow=${session.flow} step=${session.step}`,
    );

    const conversation = await this.prisma.lineConversation.findFirst({
      where: { lineMember: { lineUserId: userId } },
      select: {
        id: true,
        lastMessage: true,
        lineMember: { select: { displayName: true, pictureUrl: true } },
      },
    });

    if (!conversation) {
      this.logger.warn(
        `no LINE conversation for userId=${userId} — notification will not be clickable`,
      );
    }

    const metadata: NotificationMetadata = {
      conversationId: conversation?.id ?? null,
      displayName: conversation?.lineMember.displayName ?? null,
      pictureUrl: conversation?.lineMember.pictureUrl ?? null,
      lastMessage: conversation?.lastMessage ?? null,
      flow: session.flow,
      step: session.step,
      status: session.status,
      ...(context ? contextMetadata([], context) : {}),
    };

    const row = await this.prisma.adminNotification.create({
      data: {
        type: 'CONTACT_ADMIN',
        title: 'มีลูกค้าต้องการคำตอบจากแอดมินในขณะนี้',
        message: `${metadata.displayName ?? userId} กำลังรอคำตอบจากแอดมิน`,
        userId,
        metadata,
      },
    });

    this.notificationGateway.emitAdminNotification(toAdminNotification(row));
  }

  /**
   * Admin request from a non-LINE channel. A separate method on purpose:
   * notifyAdminRequired resolves the chat through LINE tables and its output
   * must stay exactly as it was.
   */
  async notifyChannelAdminRequired(
    params: Pick<ConversationSession, 'userId' | 'flow' | 'step' | 'status'> & {
      channel: string;
      conversationId: string;
      displayName: string | null;
      lastMessage: string | null;
    },
    context?: HandoffContext,
  ): Promise<void> {
    const metadata: NotificationMetadata = {
      conversationId: params.conversationId,
      displayName: params.displayName,
      pictureUrl: null,
      lastMessage: params.lastMessage,
      flow: params.flow,
      step: params.step,
      status: params.status,
      channel: params.channel,
      ...(context ? contextMetadata([], context) : {}),
    };

    const row = await this.prisma.adminNotification.create({
      data: {
        type: 'CONTACT_ADMIN',
        title: 'มีลูกค้าต้องการคำตอบจากแอดมินในขณะนี้',
        message: `${metadata.displayName ?? 'ลูกค้า'} (${params.channel}) กำลังรอคำตอบจากแอดมิน`,
        userId: params.userId,
        metadata,
      },
    });

    this.notificationGateway.emitAdminNotification(toAdminNotification(row));
  }

  /**
   * Adds a later question to the room's unread notification. False when there
   * is none, so the caller creates one. A retried turn changes nothing.
   *
   * The row is locked while it is read and rewritten: another question, or an
   * admin marking it read, waits instead of being overwritten.
   */
  async appendHandoffContext(
    userId: string,
    context: HandoffContext,
  ): Promise<boolean> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        { id: string; isRead: boolean; metadata: unknown }[]
      >`SELECT "id", "isRead", "metadata" FROM "adminNotifications"
        WHERE "userId" = ${userId} AND "type" = 'CONTACT_ADMIN'
        ORDER BY "createdAt" DESC LIMIT 1
        FOR UPDATE`;
      if (!row) return { listed: false };

      const questions =
        parseNotificationMetadata(row.metadata)?.questions ?? [];
      if (
        context.eventId &&
        questions.some((entry) => entry.eventId === context.eventId)
      )
        return { listed: true };
      // Read in the meantime: a new unread notification is due.
      if (row.isRead) return { listed: false };

      const updated = await tx.adminNotification.update({
        where: { id: row.id },
        data: {
          metadata: {
            ...(row.metadata as Record<string, unknown> | null),
            ...contextMetadata(questions, context),
          },
        },
      });
      return { listed: true, updated };
    });

    // After the commit, and not ADMIN_NOTIFICATION: the dashboard rings on that.
    if (outcome.updated) {
      this.notificationGateway.emitAdminNotificationUpdated(
        toAdminNotification(outcome.updated),
      );
    }
    return outcome.listed;
  }

  async list(unreadOnly = false, limit = 50): Promise<AdminNotification[]> {
    const rows = await this.prisma.adminNotification.findMany({
      where: unreadOnly ? { isRead: false } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return rows.map(toAdminNotification);
  }

  async getUnreadCount(): Promise<number> {
    return this.prisma.adminNotification.count({ where: { isRead: false } });
  }

  async markAsRead(id: string): Promise<AdminNotification> {
    const row = await this.prisma.adminNotification.update({
      where: { id },
      data: { isRead: true },
    });

    return toAdminNotification(row);
  }

  async markAllAsRead(): Promise<void> {
    await this.prisma.adminNotification.updateMany({
      where: { isRead: false },
      data: { isRead: true },
    });
  }

  /**
   * Clears the unread notifications tied to a conversation, e.g. when an admin
   * opens it. Filters on the JSON path because `conversationId` lives in
   * `metadata`; the `isRead` index still narrows the scan.
   */
  async markConversationAsRead(conversationId: string): Promise<void> {
    await this.prisma.adminNotification.updateMany({
      where: {
        isRead: false,
        metadata: { path: ['conversationId'], equals: conversationId },
      },
      data: { isRead: true },
    });
  }
}
