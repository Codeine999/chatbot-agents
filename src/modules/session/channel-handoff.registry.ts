import { Injectable } from '@nestjs/common';

export type AdminRequestResult = 'REQUESTED' | 'ALREADY_WAITING' | 'NO_ROOM';

/** What staff are told about the question; redacted where it is stored. */
export type HandoffContext = Readonly<{
  /** The turn id: a retried turn is listed once. */
  eventId?: string;
  question: string;
  summary?: string;
}>;

export interface ChannelHandoffHandler {
  readonly userIdPrefix: string;
  /** With `context`, a waiting room's notification gains the question. */
  requestAdmin(
    userId: string,
    context?: HandoffContext,
  ): Promise<AdminRequestResult>;
}

@Injectable()
export class ChannelHandoffRegistry {
  private readonly handlers: ChannelHandoffHandler[] = [];

  register(handler: ChannelHandoffHandler): void {
    if (!this.handlers.includes(handler)) this.handlers.push(handler);
  }

  /**
   * The handler whose prefix matches the user id; the longest prefix wins, so
   * a channel with an empty prefix (LINE) only gets ids nobody else claims.
   */
  find(userId: string): ChannelHandoffHandler | undefined {
    return this.handlers
      .filter((handler) => userId.startsWith(handler.userIdPrefix))
      .sort((a, b) => b.userIdPrefix.length - a.userIdPrefix.length)[0];
  }
}
