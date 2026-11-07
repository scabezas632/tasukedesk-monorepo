/**
 * ADR-0102 §2.1: the image the agent cropped in the browser, one file, passed on to the API with the agent's session. The BFF refuses a body far over the per-send
 * limit before reading it, and one that does not say its length (a chunked body) with 411, since it could not be bounded before it is buffered; the API reads the bytes again, judges their type, size and dimensions, re-encodes them and answers the new avatar.
 */
export default defineEventHandler(async (event) => {
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (!Number.isFinite(length) || length < 0) throw createError({ statusCode: 411, data: { code: 'LENGTH_REQUIRED' } });
  if (length > MAX_AVATAR_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'AVATAR_TOO_LARGE' } });
  const parts = (await readMultipartFormData(event)) ?? [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: 'INVALID_AVATAR_IMAGE' } });
  if (part.data.byteLength > MAX_AVATAR_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'AVATAR_TOO_LARGE' } });
  const file = new File([new Uint8Array(part.data)], 'avatar', { type: part.type ?? 'application/octet-stream' });
  return callApi(event, (client, options) => client.profileUploadAvatar({ file }, options));
});
