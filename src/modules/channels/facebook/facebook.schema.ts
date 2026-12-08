import { z } from 'zod';
import { isPdfName, safeFileName } from '../../../shared/media/customer-file';

/**
 * The parts of a Messenger Platform webhook the connector reads. Everything
 * else (delivery, read, reaction, referral, ...) passes through as unknown
 * keys and is dropped. https://developers.facebook.com/docs/messenger-platform/webhooks
 */
const messagingSchema = z.object({
  sender: z.object({ id: z.string() }),
  recipient: z.object({ id: z.string() }),
  timestamp: z.number(),
  message: z
    .object({
      mid: z.string().min(1),
      text: z.string().optional(),
      is_echo: z.boolean().optional(),
      attachments: z.array(z.unknown()).optional(),
    })
    .optional(),
  postback: z
    .object({
      mid: z.string().optional(),
      title: z.string().optional(),
      payload: z.string().optional(),
    })
    .optional(),
});

export const facebookWebhookSchema = z.object({
  object: z.literal('page'),
  entry: z.array(
    z.object({
      id: z.string(),
      messaging: z.array(z.unknown()).optional(),
    }),
  ),
});

export const parseMessaging = (value: unknown) =>
  messagingSchema.safeParse(value);

/**
 * A photo the customer sent. A sticker (the Like button included) can also
 * arrive as type `image`; its `sticker_id` tells them apart.
 */
const photoSchema = z.object({
  type: z.literal('image'),
  payload: z.object({
    url: z.string().url(),
    sticker_id: z.unknown().optional(),
  }),
});

/** Bounds how many messages (downloads, turns) one webhook event can fan out to. */
const MAX_PHOTOS_PER_MESSAGE = 30;

export const photoUrls = (attachments: readonly unknown[]): string[] =>
  attachments
    .flatMap((raw) => {
      const photo = photoSchema.safeParse(raw);
      return photo.success && photo.data.payload.sticker_id === undefined
        ? [photo.data.payload.url]
        : [];
    })
    .slice(0, MAX_PHOTOS_PER_MESSAGE);

/**
 * The sticker of a message, if it has one. Messenger sends one sticker per
 * message, with nothing else.
 */
export const stickerUrl = (attachments: readonly unknown[]): string | null => {
  for (const raw of attachments) {
    const photo = photoSchema.safeParse(raw);
    if (photo.success && photo.data.payload.sticker_id !== undefined)
      return photo.data.payload.url;
  }
  return null;
};

const fileSchema = z.object({
  type: z.literal('file'),
  payload: z.object({ url: z.string().url() }),
});

/** Messenger sends no file name; it is the last part of the signed URL's path. */
const nameInUrl = (url: string): string => {
  const segment = new URL(url).pathname.split('/').pop() ?? '';
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** PDF files only; other kinds stay unsupported. */
export const pdfFiles = (
  attachments: readonly unknown[],
): { url: string; name: string }[] =>
  attachments
    .flatMap((raw) => {
      const file = fileSchema.safeParse(raw);
      if (!file.success) return [];
      const { url } = file.data.payload;
      const name = nameInUrl(url);
      return isPdfName(name) ? [{ url, name: safeFileName(name) }] : [];
    })
    .slice(0, MAX_PHOTOS_PER_MESSAGE);

/** Graph API error body: `{ error: { code, error_subcode } }`. */
export const graphErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});

export const graphSendResultSchema = z.object({
  message_id: z.string().optional(),
});

/** GET /<PSID>?fields=first_name,last_name,profile_pic */
export const graphProfileSchema = z.object({
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  name: z.string().optional(),
  profile_pic: z.string().url().optional(),
});
