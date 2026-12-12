import type { AiProviderImage } from '../../ai-provider/types/ai-provider.types';

export type ImageMediaType = AiProviderImage['mediaType'];

/** File extension each accepted customer photo is stored under. */
export const IMAGE_EXTENSIONS: Record<ImageMediaType, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

/**
 * The image type of a downloaded file: the platform's `content-type` when it
 * names an accepted type, otherwise the file's magic bytes. Null = not an
 * image we keep.
 */
export function resolveImageMediaType(
  header: string | null,
  bytes: Buffer,
): ImageMediaType | null {
  const mediaType = header?.split(';')[0]?.trim().toLowerCase();

  if (
    mediaType === 'image/jpeg' ||
    mediaType === 'image/png' ||
    mediaType === 'image/webp' ||
    mediaType === 'image/gif'
  ) {
    return mediaType;
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }

  if (bytes.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }

  if (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}
