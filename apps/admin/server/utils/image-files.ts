import type { H3Event } from 'h3';

export interface ImageUploadRules {
  /** The largest file the API takes; the whole body may weigh a little more, for the envelope of the multipart. */
  readonly maxBytes: number;
  /** The code of a file that is too heavy, and of a body that is not one file: the API's own. */
  readonly tooLarge: string;
  readonly invalid: string;
}
const ENVELOPE_BYTES = 16 * 1024;

/**
 * One image of a multipart body, passed on to the API with the agent's session without its name. It refuses a body that does not say its length (411: it could not be bounded before it is
 * buffered) and one over the limit (413) before reading it; the API reads the bytes again, judges their type by content, size and dimensions, and re-encodes them.
 */
export async function readImageUpload(event: H3Event, rules: ImageUploadRules): Promise<File> {
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (!Number.isFinite(length) || length < 0) throw createError({ statusCode: 411, data: { code: 'LENGTH_REQUIRED' } });
  if (length > rules.maxBytes + ENVELOPE_BYTES) throw createError({ statusCode: 413, data: { code: rules.tooLarge } });
  const contentType = getRequestHeader(event, 'content-type') ?? '';
  const parts = contentType.startsWith('multipart/form-data') ? ((await readMultipartFormData(event)) ?? []) : [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: rules.invalid } });
  if (part.data.byteLength > rules.maxBytes) throw createError({ statusCode: 413, data: { code: rules.tooLarge } });
  return new File([new Uint8Array(part.data)], 'image', { type: part.type ?? 'application/octet-stream' });
}

/** The logo of a widget, a brand or the public pages (ADR-0107 §21). */
export const readLogoUpload = (event: H3Event): Promise<File> => readImageUpload(event, { maxBytes: MAX_WIDGET_LOGO_BYTES, tooLarge: 'WIDGET_LOGO_TOO_LARGE', invalid: 'INVALID_WIDGET_LOGO_IMAGE' });

/**
 * Passes on an image of the API as one that can neither run nor be sniffed. A logo is never kept: a new upload has the same address. An answer that is no file is never passed on.
 */
export async function sendImage(event: H3Event, file: unknown, cacheControl = 'private, no-store'): Promise<Uint8Array> {
  if (!(file instanceof Blob)) throw createError({ statusCode: 502, data: { code: 'UNKNOWN' } });
  setResponseHeaders(event, {
    'content-type': file.type === '' ? 'application/octet-stream' : file.type,
    'content-length': file.size,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': cacheControl,
  });
  return new Uint8Array(await file.arrayBuffer());
}
