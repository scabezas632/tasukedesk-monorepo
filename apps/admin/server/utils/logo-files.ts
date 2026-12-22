import type { H3Event } from 'h3';

/**
 * One logo file of a multipart body (ADR-0107 §21), passed on to the API with the agent's session. It refuses a body that does not say its length (411: it could not
 * be bounded before it is buffered) and one over the limit (413) before reading it; the API reads the bytes again, judges their type by content, size and
 * dimensions, and re-encodes them.
 */
export async function readLogoUpload(event: H3Event): Promise<File> {
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (!Number.isFinite(length) || length < 0) throw createError({ statusCode: 411, data: { code: 'LENGTH_REQUIRED' } });
  if (length > MAX_WIDGET_LOGO_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
  const contentType = getRequestHeader(event, 'content-type') ?? '';
  const parts = contentType.startsWith('multipart/form-data') ? ((await readMultipartFormData(event)) ?? []) : [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: 'INVALID_WIDGET_LOGO_IMAGE' } });
  if (part.data.byteLength > MAX_WIDGET_LOGO_BYTES) throw createError({ statusCode: 413, data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
  return new File([new Uint8Array(part.data)], 'logo', { type: part.type ?? 'application/octet-stream' });
}

/**
 * Streams a logo of the API as an image that can neither run nor be sniffed, and that is never kept (a new upload has the same address). An answer that is no file
 * is never passed on.
 */
export async function sendLogo(event: H3Event, file: unknown): Promise<Uint8Array> {
  if (!(file instanceof Blob)) throw createError({ statusCode: 502, data: { code: 'UNKNOWN' } });
  setResponseHeaders(event, {
    'content-type': file.type === '' ? 'application/octet-stream' : file.type,
    'content-length': file.size,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, no-store',
  });
  return new Uint8Array(await file.arrayBuffer());
}
