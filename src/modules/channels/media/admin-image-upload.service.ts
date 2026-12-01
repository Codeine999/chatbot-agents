import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FileStorageService } from '../../../infra/storage/file-storage.service';
import {
  InvalidOutboundImageError,
  OUTBOUND_IMAGE_MAX_BYTES,
  prepareOutboundImage,
  type PreparedImage,
} from '../../../shared/media/outbound-image';
import { MultipartUploadService } from '../../../shared/upload/multipart-upload.service';

/** Where admin-sent chat photos live (public bucket, random names). */
export const ADMIN_CHAT_IMAGE_FOLDER = 'chat/admin-images';

/** Lowest common denominator of what browsers label photos as. */
const ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

const uploadSchema = z
  .object({
    image: z.object({
      fieldname: z.literal('image'),
      mimetype: z.enum(ACCEPTED_MIME_TYPES, {
        message: 'image must be a JPEG, PNG, WebP or GIF file',
      }),
      size: z.number().int().positive('image must not be empty'),
      buffer: z.instanceof(Buffer),
    }),
    clientRequestId: z.string().uuid().optional(),
  })
  .strict();

export type AdminImageUpload = Readonly<{
  bytes: Buffer;
  clientRequestId?: string;
}>;

/** Public references of a stored photo; https URLs. */
export type StoredAdminImage<Preview extends boolean> = Readonly<{
  original: string;
  /** LINE's chat thumbnail; other platforms make their own. */
  preview: Preview extends true ? string : undefined;
}>;

/**
 * An admin photo for a customer chat (LINE, Facebook): parsed from multipart,
 * re-encoded, stored.
 *
 * The files are public with unguessable names: LINE needs an https URL it can
 * fetch for as long as the customer keeps the chat, and a signed URL expires
 * after at most 7 days.
 */
@Injectable()
export class AdminImageUploadService {
  constructor(
    private readonly multipart: MultipartUploadService,
    private readonly storage: FileStorageService,
  ) {}

  /** `image` (file) and an optional `clientRequestId` (uuid) field. */
  async parse(request: FastifyRequest): Promise<AdminImageUpload> {
    const { image, clientRequestId } = await this.multipart.parseDto(
      request,
      uploadSchema,
      {
        maxFileSize: OUTBOUND_IMAGE_MAX_BYTES,
        maxFiles: 1,
        maxFields: 1,
        notMultipartMessage: 'Send the image as multipart field "image"',
        invalidMultipartMessage: 'Invalid multipart image upload',
        fileTooLargeMessage: `The image must be ${OUTBOUND_IMAGE_MAX_BYTES / 1024 / 1024}MB or smaller`,
      },
    );
    return { bytes: image.buffer, clientRequestId };
  }

  /** Re-encodes and stores the photo; nothing is kept when any step fails. */
  async store<Preview extends boolean>(
    bytes: Buffer,
    { preview }: { preview: Preview },
  ): Promise<StoredAdminImage<Preview>> {
    let prepared: PreparedImage;
    try {
      prepared = await prepareOutboundImage(bytes);
    } catch (error) {
      if (error instanceof InvalidOutboundImageError)
        throw error.reason === 'TOO_MANY_PIXELS'
          ? new PayloadTooLargeException(error.message)
          : new BadRequestException(error.message);
      throw error;
    }

    const stored: string[] = [];
    try {
      for (const body of preview
        ? [prepared.original, prepared.preview]
        : [prepared.original])
        stored.push(
          await this.storage.upload({
            visibility: 'public',
            folder: ADMIN_CHAT_IMAGE_FOLDER,
            body,
            contentType: 'image/jpeg',
            extension: '.jpg',
          }),
        );
    } catch (error) {
      await this.remove(stored);
      throw error;
    }

    // The local driver stores `/uploads/...`, which no platform can fetch.
    if (!stored.every((url) => url.startsWith('https://'))) {
      await this.remove(stored);
      throw new ServiceUnavailableException(
        'Sending images needs public https storage (STORAGE_DRIVER=r2 with R2_PUBLIC_URL)',
      );
    }
    return {
      original: stored[0],
      preview: stored[1],
    } as StoredAdminImage<Preview>;
  }

  /** Cleanup of files a request stored but did not use. Never throws. */
  async remove(references: readonly (string | null | undefined)[]) {
    await Promise.all(
      references.map((reference) =>
        this.storage.remove(reference, ADMIN_CHAT_IMAGE_FOLDER),
      ),
    );
  }
}
