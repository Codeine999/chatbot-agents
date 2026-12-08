import type {
  InboundFile,
  InboundImage,
  InboundMessage,
} from './channel-connector';

/** One stored `channelMessages` row of a platform message. */
export type InboundPart = Readonly<{
  externalMessageId: string;
  text: string;
  unsupported?: boolean;
  image?: InboundImage;
  file?: InboundFile;
  sticker?: InboundImage;
}>;

/**
 * As on LINE, every photo and file is its own stored message. All parts stay in
 * the one queue job of their platform message and run in turn, so an album never
 * competes with itself for the room lock, and the abuse limits count it once.
 *
 * Attachments come first: they send nothing, so a reply the platform keeps
 * refusing cannot stop them from being stored. The text (or unsupported notice)
 * keeps the platform id; without one the first attachment does. A redelivery
 * produces the same ids.
 */
export function messageParts(message: InboundMessage): InboundPart[] {
  const {
    externalMessageId,
    text,
    unsupported,
    images = [],
    files = [],
    sticker,
  } = message;
  const attachments = [
    ...images.map((image) => ({ image })),
    ...files.map((file) => ({ file })),
    ...(sticker ? [{ sticker }] : []),
  ];
  const hasBody = Boolean(text || unsupported) || !attachments.length;
  const parts: InboundPart[] = attachments.map((attachment, index) => {
    const position = hasBody ? index + 1 : index;
    return {
      externalMessageId: position
        ? `${externalMessageId}#${position}`
        : externalMessageId,
      text: '',
      ...attachment,
    };
  });
  return hasBody ? [...parts, { externalMessageId, text, unsupported }] : parts;
}
