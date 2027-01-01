import type { Attachment } from '@tasuke/sdk';
import { problemCode } from './problem';

/**
 * ADR-0049 §2: the limits the panel checks before it uploads, so that an agent hears at once what the API would answer. They are the installation's defaults;
 * an installation that lowers them is still enforced by the API (its 413 and 422 reach the agent with the same words).
 */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 10;
/** The total of the files of a reply that goes out (the API's `ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES`). */
export const MAX_OUTBOUND_MESSAGE_BYTES = 18 * 1024 * 1024;

/**
 * The raster images the API shows inline (ADR-0049 §4, ADR-0166 §2): the only ones the panel previews. Never one the antivirus could not check (ADR-0193 §4):
 * a preview opens it before its reader decides to.
 */
const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']);
export const isPreviewable = (attachment: Pick<Attachment, 'contentType' | 'scanStatus' | 'copying'>): boolean => PREVIEWABLE.has(attachment.contentType) && isDownloadable(attachment) && attachment.scanStatus !== 'UNSCANNABLE';

/** The videos the API takes (ADR-0123 §4): played in the page from a blob of the whole download (ADR-0123 §5), never as a preview. */
const PLAYABLE = new Set(['video/webm', 'video/mp4']);
export const isPlayable = (attachment: Pick<Attachment, 'contentType' | 'scanStatus' | 'copying'>): boolean => PLAYABLE.has(attachment.contentType) && isDownloadable(attachment);

/** ADR-0049 §5: a file the scanner holds back is shown blocked, never offered; nor is one whose bytes are still being copied to a moved ticket (ADR-0095 section 4). */
export const isDownloadable = (attachment: Pick<Attachment, 'scanStatus' | 'copying'>): boolean => attachment.copying !== true && attachment.scanStatus !== 'PENDING' && attachment.scanStatus !== 'INFECTED';

/** ADR-0072 §8: a file whose retention ran out has no bytes and no name left: it is shown as «Adjunto expirado» and never offered. */
export const isExpired = (attachment: Pick<Attachment, 'expiredAt'>): boolean => attachment.expiredAt !== null;

/** The BFF route of a file: the panel never sees the API's address, its token or where the bytes are stored. */
export const attachmentUrl = (ticketId: string, attachmentId: string, inline = false): string =>
  `/api/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}${inline ? '?disposition=inline' : ''}`;

/** ADR-0110 §5: the BFF route of a file of the conversation of an internal request, by the origin ticket (whose readers may read it) and the dependent ticket. */
export const internalRequestAttachmentUrl = (originTicketId: string, dependentTicketId: string, attachmentId: string, inline = false): string =>
  `/api/tickets/${encodeURIComponent(originTicketId)}/dependencies/${encodeURIComponent(dependentTicketId)}/attachments/${encodeURIComponent(attachmentId)}${inline ? '?disposition=inline' : ''}`;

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

/**
 * ADR-0180 §3: the code the copy of a refused upload is chosen by: a file refused for its macros has its own, since whoever attached it can put it right; any other
 * refusal keeps the code of the API.
 */
export const fileRefusalCode = (code: string, reason: string | undefined): string => (code === 'ATTACHMENT_TYPE_NOT_ALLOWED' && reason === 'MACROS' ? 'ATTACHMENT_WITH_MACROS' : code);

/** What the panel refuses before uploading, with the code of the API's own refusal, so both read the same; `undefined` when it may go. */
export function refusalOf(file: { readonly size: number }, alreadyAttached: number): string | undefined {
  if (alreadyAttached >= MAX_FILES) return 'TOO_MANY_ATTACHMENTS';
  if (file.size === 0) return 'INVALID_ATTACHMENT';
  if (file.size > MAX_FILE_BYTES) return 'ATTACHMENT_TOO_LARGE';
  return undefined;
}

export type DownloadOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export interface DownloadDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly save: (blob: Blob, filename: string) => void;
}

/** Hands the browser a file it already holds, under its name: a link to an object URL that lives only for the click. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export type FetchedAttachment = { readonly ok: true; readonly blob: Blob } | { readonly ok: false; readonly code: string };

/**
 * The bytes of a file through the BFF, or the code of its refusal (ADR-0072 §8: 410 ATTACHMENT_EXPIRED when its retention ran out; UNKNOWN when there is no
 * problem). With `type`, the blob is retyped: the BFF hands every file over as application/octet-stream, and a video plays only as the video it is (ADR-0123 §5).
 */
export async function fetchAttachmentBlob(url: string, type?: string, deps: Pick<DownloadDeps, 'fetch'> = { fetch: (input, init) => fetch(input, init) }): Promise<FetchedAttachment> {
  let response: Response;
  try {
    response = await deps.fetch(url, { credentials: 'same-origin' });
  } catch {
    return { ok: false, code: 'UNKNOWN' };
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    return { ok: false, code: problemCode({ data: body }) };
  }
  try {
    const blob = await response.blob();
    return { ok: true, blob: type === undefined ? blob : new Blob([blob], { type }) };
  } catch {
    return { ok: false, code: 'UNKNOWN' };
  }
}

/** A download through the BFF that can fail with words: the file is fetched first and saved only when it arrived (a file about to expire still carries its name). */
export async function downloadAttachment(url: string, filename: string, deps: DownloadDeps = { fetch: (input, init) => fetch(input, init), save: saveBlob }): Promise<DownloadOutcome> {
  const fetched = await fetchAttachmentBlob(url, undefined, deps);
  if (!fetched.ok) return fetched;
  deps.save(fetched.blob, filename);
  return { ok: true };
}
