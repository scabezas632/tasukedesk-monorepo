/**
 * One more file of the signature (`POST /v1/products/{productId}/reply-settings/signature-attachments`, ADR-0087 §5): a logo the PRODUCT_ADMIN puts in the
 * signature, passed on to the API with the agent's session. The BFF refuses a body far over the limit before reading it; the API reads the file again and judges
 * its type (raster images only), its size and the signature's cap (assumption A6), and answers what it kept.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (Number.isFinite(length) && length > MAX_UPLOAD_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'ATTACHMENT_TOO_LARGE' } });
  const contentType = getRequestHeader(event, 'content-type') ?? '';
  const parts = contentType.startsWith('multipart/form-data') ? ((await readMultipartFormData(event)) ?? []) : [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: 'INVALID_ATTACHMENT' } });
  const file = new File([new Uint8Array(part.data)], part.filename as string, { type: part.type ?? 'application/octet-stream' });
  return callApi(event, (client, options) => client.signatureAttachmentsAdd(productId, { file }, options));
});
