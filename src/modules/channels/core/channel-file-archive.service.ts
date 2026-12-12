import { Injectable, Logger } from '@nestjs/common';
import { FileStorageService } from '../../../infra/storage/file-storage.service';
import { PrismaService } from '../../../prisma/prisma.service';
import type { StoredChannelKind } from '../../../shared/channel/channel-kinds';
import {
  CUSTOMER_FILE_EXTENSION,
  CUSTOMER_FILE_MEDIA_TYPE,
  isPdf,
} from '../../../shared/media/customer-file';
import type { InboundFile } from './channel-connector';
import { ChannelConnectorRegistry } from './channel-connector.registry';

/** Customer files live here, private: on R2 they are only reachable by signed URL. */
export const CHANNEL_FILE_FOLDER = 'channel/files';

/**
 * ChannelImageArchiveService for PDF files: keeps a copy so staff can download
 * it after the platform URL expires. A failure only leaves `mediaUrl` null
 * (logged).
 */
@Injectable()
export class ChannelFileArchiveService {
  private readonly logger = new Logger(ChannelFileArchiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly connectors: ChannelConnectorRegistry,
  ) {}

  /** Downloads a customer file and stores it. Returns immediately. */
  fetchAndKeep(
    kind: StoredChannelKind,
    messageId: string,
    file: InboundFile,
  ): void {
    void this.store(kind, messageId, file).catch((error: unknown) => {
      this.logger.warn(
        `${kind} file of message=${messageId} not archived: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  /** Awaitable form of `fetchAndKeep`. */
  async store(
    kind: StoredChannelKind,
    messageId: string,
    file: InboundFile,
  ): Promise<string | null> {
    const row = await this.prisma.channelMessage.findUnique({
      where: { id: messageId },
      select: { mediaUrl: true },
    });
    // A redelivered event finds the copy already stored.
    if (!row || row.mediaUrl) return row?.mediaUrl ?? null;

    const connector = this.connectors.find(kind);
    if (!connector?.fetchFile) return null;
    const body = await connector.fetchFile(file);
    if (!isPdf(body)) throw new Error('not a PDF');
    const reference = await this.storage.upload({
      visibility: 'private',
      folder: CHANNEL_FILE_FOLDER,
      body,
      contentType: CUSTOMER_FILE_MEDIA_TYPE,
      extension: CUSTOMER_FILE_EXTENSION,
    });

    // The first write wins; the loser's file is removed, not orphaned.
    // The platform does not announce the size, so it is recorded here.
    const saved = await this.prisma.channelMessage.updateMany({
      where: { id: messageId, mediaUrl: null },
      data: { mediaUrl: reference, fileSize: body.length },
    });
    if (!saved.count) {
      await this.storage.remove(reference, CHANNEL_FILE_FOLDER);
      return null;
    }
    return reference;
  }
}
