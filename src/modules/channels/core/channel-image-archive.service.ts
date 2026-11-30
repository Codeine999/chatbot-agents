import { Injectable, Logger } from '@nestjs/common';
import { FileStorageService } from '../../../infra/storage/file-storage.service';
import { PrismaService } from '../../../prisma/prisma.service';
import type { StoredChannelKind } from '../../../shared/channel/channel-kinds';
import { IMAGE_EXTENSIONS } from '../../../shared/media/image-media-type';
import type { InboundImage } from './channel-connector';
import { ChannelConnectorRegistry } from './channel-connector.registry';

/** Customer photos live here, private: on R2 they are only reachable by signed URL. */
export const CHANNEL_IMAGE_FOLDER = 'channel/images';

/**
 * LineImageArchiveService for channel* rooms: keeps a copy of each photo a
 * customer sends, so the admin inbox can show it after the platform URL
 * expires. The reference goes into `channelMessages.mediaUrl` of the
 * customer's message; the platform's connector does the download.
 *
 * Never part of the turn: it runs after the message is stored, outside any
 * transaction, and a failure only leaves `mediaUrl` null (logged). Nothing
 * waits for it and nothing fails because of it.
 */
@Injectable()
export class ChannelImageArchiveService {
  private readonly logger = new Logger(ChannelImageArchiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly connectors: ChannelConnectorRegistry,
  ) {}

  /** Downloads a customer photo and stores it. Returns immediately. */
  fetchAndKeep(
    kind: StoredChannelKind,
    messageId: string,
    image: InboundImage,
  ): void {
    void this.store(kind, messageId, image).catch((error: unknown) => {
      this.logger.warn(
        `${kind} image of message=${messageId} not archived: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  /** Awaitable form of `fetchAndKeep`. */
  async store(
    kind: StoredChannelKind,
    messageId: string,
    image: InboundImage,
  ): Promise<string | null> {
    const row = await this.prisma.channelMessage.findUnique({
      where: { id: messageId },
      select: { mediaUrl: true },
    });
    // A redelivered event finds the copy already stored.
    if (!row || row.mediaUrl) return row?.mediaUrl ?? null;

    const connector = this.connectors.find(kind);
    if (!connector?.fetchImage) return null;
    const { body, mediaType } = await connector.fetchImage(image);
    const reference = await this.storage.upload({
      visibility: 'private',
      folder: CHANNEL_IMAGE_FOLDER,
      body,
      contentType: mediaType,
      extension: IMAGE_EXTENSIONS[mediaType],
    });

    // Two workers can race on one redelivered event; the first write wins and
    // the loser's file is removed instead of left orphaned.
    const saved = await this.prisma.channelMessage.updateMany({
      where: { id: messageId, mediaUrl: null },
      data: { mediaUrl: reference },
    });
    if (!saved.count) {
      await this.storage.remove(reference, CHANNEL_IMAGE_FOLDER);
      return null;
    }
    return reference;
  }
}
