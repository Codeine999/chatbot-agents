import {
  CUSTOMER_FILE_TIMEOUT_MS,
  MAX_CUSTOMER_FILE_BYTES,
} from '../../../shared/media/customer-file';
import {
  resolveImageMediaType,
  type ImageMediaType,
} from '../../../shared/media/image-media-type';
import { readCapped } from '../../../shared/media/read-capped';
import type { DownloadedImage } from '../core/channel-connector';

/** Media is only downloaded from Meta's own hosts (and their subdomains). */
const META_MEDIA_HOSTS = ['fbcdn.net', 'fbsbx.com', 'facebook.com'];
/** Same default cap as LINE photos (`LINE_AI_IMAGE_MAX_BYTES`). */
export const MAX_MESSENGER_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/**
 * Downloads one customer attachment from the signed URL in the webhook. No Page
 * token is sent: the URL carries its own signature. Redirects are followed by
 * hand so every hop is checked. Errors never contain the URL (its query is the
 * signature).
 */
async function downloadMetaMedia(
  url: string,
  timeoutMs: number,
  maxBytes: number,
  label: string,
): Promise<{ body: Buffer; contentType: string | null }> {
  const signal = AbortSignal.timeout(timeoutMs);
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertMetaMediaUrl(target, label);
    const response = await fetch(target, { redirect: 'manual', signal });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      target = new URL(location, target).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${label} HTTP ${response.status}`);
    }
    return {
      body: await readCapped(response, maxBytes, label),
      contentType: response.headers.get('content-type'),
    };
  }
  throw new Error(`${label} redirected too many times`);
}

export async function downloadMessengerImage(
  url: string,
  timeoutMs: number,
): Promise<DownloadedImage> {
  const { body, contentType } = await downloadMetaMedia(
    url,
    timeoutMs,
    MAX_MESSENGER_IMAGE_BYTES,
    'Messenger image',
  );
  const mediaType: ImageMediaType | null = resolveImageMediaType(
    contentType,
    body,
  );
  if (!mediaType)
    throw new Error('Messenger attachment is not a supported image');
  return { body, mediaType };
}

export async function downloadMessengerFile(url: string): Promise<Buffer> {
  const { body } = await downloadMetaMedia(
    url,
    CUSTOMER_FILE_TIMEOUT_MS,
    MAX_CUSTOMER_FILE_BYTES,
    'Messenger file',
  );
  return body;
}

function assertMetaMediaUrl(url: string, label: string): void {
  const { protocol, hostname } = new URL(url);
  const allowed = META_MEDIA_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
  if (protocol !== 'https:' || !allowed)
    throw new Error(`${label} URL is not an https Meta host: ${hostname}`);
}
