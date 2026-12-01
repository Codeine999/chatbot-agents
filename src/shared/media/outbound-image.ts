import sharp from 'sharp';
import { resolveImageMediaType } from './image-media-type';

/**
 * Largest upload accepted. What is sent is re-encoded to a ≤2048px JPEG, far
 * under LINE's 10MB and Messenger's 25MB limits. The upload is held in
 * memory while it is re-encoded, so this bounds memory per request.
 */
export const OUTBOUND_IMAGE_MAX_BYTES = 50 * 1024 * 1024;

/** Longest side of the image a customer receives. */
const ORIGINAL_MAX_SIDE = 2048;
/** Longest side of the thumbnail LINE shows in the chat (LINE allows ≤ 1MB). */
const PREVIEW_MAX_SIDE = 480;
/** Refuses decompression bombs: a small file that expands to a huge bitmap. */
const MAX_INPUT_PIXELS = 40_000_000;

export type PreparedImage = Readonly<{
  original: Buffer;
  preview: Buffer;
}>;

const INVALID_IMAGE_MESSAGES = {
  NOT_IMAGE: 'The file is not a JPEG, PNG, WebP or GIF image',
  CORRUPT: 'The image file is damaged or incomplete',
  TOO_MANY_PIXELS: `The image is too large: at most ${MAX_INPUT_PIXELS / 1_000_000} megapixels`,
} as const;

export class InvalidOutboundImageError extends Error {
  constructor(readonly reason: keyof typeof INVALID_IMAGE_MESSAGES) {
    super(INVALID_IMAGE_MESSAGES[reason]);
    this.name = 'InvalidOutboundImageError';
  }
}

/**
 * Turns an admin's upload into what LINE and Facebook both accept: JPEG
 * (LINE takes only JPEG and PNG), turned upright, transparency on white, at
 * most 2048px, plus a small preview. Re-encoding also drops EXIF, so a phone
 * photo's GPS position never reaches the customer.
 *
 * The type is read from the bytes, never from the file name or the browser's
 * content type. An animated GIF is sent as its first frame.
 */
export async function prepareOutboundImage(
  bytes: Buffer,
): Promise<PreparedImage> {
  if (!resolveImageMediaType(null, bytes))
    throw new InvalidOutboundImageError('NOT_IMAGE');

  const source = () =>
    sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .flatten({ background: '#ffffff' });

  try {
    const [original, preview] = await Promise.all([
      source()
        .resize(ORIGINAL_MAX_SIDE, ORIGINAL_MAX_SIDE, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 85 })
        .toBuffer(),
      source()
        .resize(PREVIEW_MAX_SIDE, PREVIEW_MAX_SIDE, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 75 })
        .toBuffer(),
    ]);
    return { original, preview };
  } catch (error) {
    // sharp refuses a bitmap over limitInputPixels before decoding it.
    if (error instanceof Error && /pixel limit/i.test(error.message))
      throw new InvalidOutboundImageError('TOO_MANY_PIXELS');
    // Corrupt or truncated data behind valid magic bytes.
    throw new InvalidOutboundImageError('CORRUPT');
  }
}
