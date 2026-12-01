import {
  BadRequestException,
  HttpException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { ZodValidationException } from 'nestjs-zod';
import type { z } from 'zod';
import type {
  MultipartPayload,
  ParseMultipartOptions,
  UploadedFile,
} from './multipart-upload.types';

@Injectable()
export class MultipartUploadService {
  async parseDto<TOutput>(
    request: FastifyRequest,
    schema: z.ZodType<TOutput>,
    options: ParseMultipartOptions,
  ): Promise<TOutput> {
    const multipart = await this.parse(request, options);
    return this.validate(schema, this.toDtoPayload(multipart));
  }

  async parse(
    request: FastifyRequest,
    options: ParseMultipartOptions,
  ): Promise<MultipartPayload> {
    if (!request.isMultipart()) {
      throw new BadRequestException(
        options.notMultipartMessage ?? 'Multipart form data is required',
      );
    }

    const maxFiles = options.maxFiles ?? 1;
    const maxFields = options.maxFields ?? 20;
    const fields = new Map<string, string>();
    const files = new Map<string, UploadedFile>();

    try {
      for await (const part of request.parts({
        limits: {
          files: maxFiles,
          fields: maxFields,
          parts: maxFiles + maxFields,
          fileSize: options.maxFileSize,
        },
      })) {
        if (fields.has(part.fieldname) || files.has(part.fieldname)) {
          throw new BadRequestException(
            `Multipart field "${part.fieldname}" must only be sent once`,
          );
        }

        if (part.type === 'field') {
          if (part.valueTruncated) {
            throw new BadRequestException(
              `Multipart field "${part.fieldname}" is too large`,
            );
          }

          fields.set(part.fieldname, String(part.value).trim());
          continue;
        }

        const buffer = await part.toBuffer();
        if (part.file.truncated) throw this.fileTooLarge(options);

        files.set(part.fieldname, {
          fieldname: part.fieldname,
          filename: part.filename,
          encoding: part.encoding,
          mimetype: part.mimetype,
          size: buffer.length,
          buffer,
        });
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // @fastify/multipart throws this from toBuffer() past `fileSize`.
      if ((error as { code?: unknown })?.code === 'FST_REQ_FILE_TOO_LARGE')
        throw this.fileTooLarge(options);
      throw new BadRequestException(
        options.invalidMultipartMessage ?? 'Invalid multipart form data',
      );
    }

    return { fields, files };
  }

  private fileTooLarge(options: ParseMultipartOptions) {
    return new PayloadTooLargeException(
      options.fileTooLargeMessage ??
        `File exceeds the upload size limit (${Math.floor(options.maxFileSize / 1024 / 1024)}MB)`,
    );
  }

  toDtoPayload(payload: MultipartPayload): Record<string, unknown> {
    const entries: Array<[string, unknown]> = [];
    entries.push(...payload.fields, ...payload.files);
    return Object.fromEntries(entries);
  }

  validate<TOutput>(schema: z.ZodType<TOutput>, value: unknown): TOutput {
    const result = schema.safeParse(value);
    if (!result.success) {
      throw new ZodValidationException(result.error);
    }

    return result.data;
  }
}
