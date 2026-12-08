import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { FileStorageService } from '../../../../infra/storage/file-storage.service';
import {
  CUSTOMER_FILE_EXTENSION,
  CUSTOMER_FILE_MEDIA_TYPE,
  isPdf,
} from '../../../../shared/media/customer-file';
import { LineService } from '../delivery/line-reply.service';

/** Customer files live here, private: on R2 they are only reachable by signed URL. */
export const LINE_FILE_FOLDER = 'line/files';

/**
 * LineImageArchiveService for PDF files: keeps a copy so staff can download it
 * after LINE deletes the original. A failure only leaves `mediaUrl` null
 * (logged).
 */
@Injectable()
export class LineFileArchiveService {
  private readonly logger = new Logger(LineFileArchiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly line: LineService,
  ) {}

  /** Downloads a customer file from LINE and stores it. Returns immediately. */
  fetchAndKeep(lineMessageId: string): void {
    void this.store(lineMessageId).catch((error: unknown) => {
      this.logger.warn(
        `LINE file ${lineMessageId} not archived: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  /** Awaitable form of `fetchAndKeep`. */
  async store(lineMessageId: string): Promise<string | null> {
    const row = await this.prisma.lineChatHistory.findUnique({
      where: { lineMessageId },
      select: { id: true, mediaUrl: true },
    });
    // A redelivered event finds the copy already stored.
    if (!row || row.mediaUrl) return row?.mediaUrl ?? null;

    const body = await this.line.getFileContent(lineMessageId);
    if (!isPdf(body)) throw new Error('not a PDF');
    const reference = await this.storage.upload({
      visibility: 'private',
      folder: LINE_FILE_FOLDER,
      body,
      contentType: CUSTOMER_FILE_MEDIA_TYPE,
      extension: CUSTOMER_FILE_EXTENSION,
    });

    // The first write wins; the loser's file is removed, not orphaned.
    const saved = await this.prisma.lineChatHistory.updateMany({
      where: { id: row.id, mediaUrl: null },
      data: { mediaUrl: reference },
    });
    if (!saved.count) {
      await this.storage.remove(reference, LINE_FILE_FOLDER);
      return null;
    }
    return reference;
  }
}
