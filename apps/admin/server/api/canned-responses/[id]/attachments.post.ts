/**
 * One more file of a quick reply (`POST /v1/canned-responses/{id}/attachments`, ADR-0080 §7), passed on to the API with the agent's session. The BFF refuses a body far
 * over the per-file limit before reading it; the API reads the file again, judges its type, its size and the reply's limits (10 files, 18 MB), and answers what it kept.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (Number.isFinite(length) && length > MAX_UPLOAD_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'ATTACHMENT_TOO_LARGE' } });
  const contentType = getRequestHeader(event, 'content-type') ?? '';
  const parts = contentType.startsWith('multipart/form-data') ? ((await readMultipartFormData(event)) ?? []) : [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: 'INVALID_ATTACHMENT' } });
  const file = new File([new Uint8Array(part.data)], part.filename as string, { type: part.type ?? 'application/octet-stream' });
  return callApi(event, (client, options) => client.cannedResponsesAddAttachment(id, { file }, options));
});
