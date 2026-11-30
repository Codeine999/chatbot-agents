import {
  resolveImageMediaType,
  type ImageMediaType,
} from '../../../shared/media/image-media-type';
import type { DownloadedImage } from '../core/channel-connector';

/** Photos are only downloaded from Meta's own hosts (and their subdomains). */
const META_MEDIA_HOSTS = ['fbcdn.net', 'fbsbx.com', 'facebook.com'];
/** Same default cap as LINE photos (`LINE_AI_IMAGE_MAX_BYTES`). */
export const MAX_MESSENGER_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/**
 * Downloads one customer photo from the signed URL in the webhook. No Page
 * token is sent: the URL carries its own signature. Redirects are followed by
 * hand so every hop is checked. Errors never contain the URL (its query is the
 * signature).
 */
export async function downloadMessengerImage(
  url: string,
  timeoutMs: number,
): Promise<DownloadedImage> {
  const signal = AbortSignal.timeout(timeoutMs);
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertMetaMediaUrl(target);
    const response = await fetch(target, { redirect: 'manual', signal });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      target = new URL(location, target).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Messenger image HTTP ${response.status}`);
    }
    const body = await readCapped(response, MAX_MESSENGER_IMAGE_BYTES);
    const mediaType: ImageMediaType | null = resolveImageMediaType(
      response.headers.get('content-type'),
      body,
    );
    if (!mediaType)
      throw new Error('Messenger attachment is not a supported image');
    return { body, mediaType };
  }
  throw new Error('Messenger image redirected too many times');
}

function assertMetaMediaUrl(url: string): void {
  const { protocol, hostname } = new URL(url);
  const allowed = META_MEDIA_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
  if (protocol !== 'https:' || !allowed)
    throw new Error(
      `Messenger image URL is not an https Meta host: ${hostname}`,
    );
}

/** Stops reading at the cap, whatever `content-length` claimed. */
async function readCapped(response: Response, max: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new Error('Messenger image is too large');
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value = chunk.value as Uint8Array;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error('Messenger image is too large');
    }
    chunks.push(value);
  }
  if (!size) throw new Error('Messenger image is empty');
  return Buffer.concat(chunks);
}
