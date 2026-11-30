import type { InboundImage, InboundMessage } from './channel-connector';

/** One stored `channelMessages` row of a platform message. */
export type InboundPart = Readonly<{
  externalMessageId: string;
  text: string;
  unsupported?: boolean;
  image?: InboundImage;
}>;

/**
 * As on LINE, every photo is its own stored message. All parts stay in the one
 * queue job of their platform message and run in turn, so an album never
 * competes with itself for the room lock, and the abuse limits count it once.
 *
 * Photos come first: they send nothing, so a reply the platform keeps refusing
 * cannot stop them from being stored. The text (or unsupported notice) keeps
 * the platform id; without one the first photo does. A redelivery produces the
 * same ids.
 */
export function messageParts(message: InboundMessage): InboundPart[] {
  const { externalMessageId, text, unsupported, images = [] } = message;
  const hasBody = Boolean(text || unsupported) || !images.length;
  const photos: InboundPart[] = images.map((image, index) => {
    const position = hasBody ? index + 1 : index;
    return {
      externalMessageId: position
        ? `${externalMessageId}#${position}`
        : externalMessageId,
      text: '',
      image,
    };
  });
  return hasBody
    ? [...photos, { externalMessageId, text, unsupported }]
    : photos;
}
