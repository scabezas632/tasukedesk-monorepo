import type { Attachment } from '@tasuke/sdk';

/**
 * ADR-0049 §2: the limits the panel checks before it uploads, so that an agent hears at once what the API would answer. They are the installation's defaults;
 * an installation that lowers them is still enforced by the API (its 413 and 422 reach the agent with the same words).
 */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 10;

/** The raster images the API shows inline (ADR-0049 §4): the only ones the panel previews. */
const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const isPreviewable = (attachment: Pick<Attachment, 'contentType' | 'scanStatus'>): boolean => PREVIEWABLE.has(attachment.contentType) && isDownloadable(attachment);

/** ADR-0049 §5: a file the scanner holds back is shown blocked, never offered. */
export const isDownloadable = (attachment: Pick<Attachment, 'scanStatus'>): boolean => attachment.scanStatus !== 'PENDING' && attachment.scanStatus !== 'INFECTED';

/** ADR-0072 §8: a file whose retention ran out has no bytes and no name left: it is never offered (its own «Adjunto expirado» line is ADR-0072 T8). */
export const isExpired = (attachment: Pick<Attachment, 'expiredAt'>): boolean => attachment.expiredAt !== null;

/** The BFF route of a file: the panel never sees the API's address, its token or where the bytes are stored. */
export const attachmentUrl = (ticketId: string, attachmentId: string, inline = false): string =>
  `/api/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}${inline ? '?disposition=inline' : ''}`;

/** `1,2 MB`, `830 KB`, `12 B`, in the locale of the panel. */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
}

/** What the panel refuses before uploading, with the code of the API's own refusal, so both read the same; `undefined` when it may go. */
export function refusalOf(file: { readonly size: number }, alreadyAttached: number): string | undefined {
  if (alreadyAttached >= MAX_FILES) return 'TOO_MANY_ATTACHMENTS';
  if (file.size === 0) return 'INVALID_ATTACHMENT';
  if (file.size > MAX_FILE_BYTES) return 'ATTACHMENT_TOO_LARGE';
  return undefined;
}
