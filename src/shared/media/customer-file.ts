/**
 * Files a customer may send to the inbox: PDF only. The bot never reads them;
 * staff download them. Nothing here scans for viruses.
 */
export const MAX_CUSTOMER_FILE_BYTES = 10 * 1024 * 1024;
export const CUSTOMER_FILE_MEDIA_TYPE = 'application/pdf';
export const CUSTOMER_FILE_EXTENSION = '.pdf';
/** A 10 MB download needs longer than a text API call. */
export const CUSTOMER_FILE_TIMEOUT_MS = 30_000;

const MAX_NAME_LENGTH = 150;

export function isPdfName(name: string): boolean {
  return name.trim().toLowerCase().endsWith(CUSTOMER_FILE_EXTENSION);
}

/** The bytes decide, not the name or the platform's content-type. */
export function isPdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
}

/**
 * The customer-chosen name, safe to show and to put in a download header:
 * no path parts, control or direction-override characters, bounded length.
 */
export function safeFileName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}"<>:|?*]/gu, '')
    .trim();
  const stem = base.replace(/\.pdf$/i, '').replace(/^\.+/, '');
  return `${[...stem].slice(0, MAX_NAME_LENGTH).join('') || 'file'}${CUSTOMER_FILE_EXTENSION}`;
}
