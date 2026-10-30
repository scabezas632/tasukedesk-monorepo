/**
 * One of the signature's own files (`GET /v1/products/{productId}/reply-settings/signature-attachments/{attachmentId}`, ADR-0087 §5): its preview in the settings
 * and the logo of a reply's signature in the thread, for any agent with a role in the product (the API decides). The SDK reads it whole (at most 1 MiB, A6), and
 * the BFF answers it as an image that can neither run nor be cached, as a ticket's file is answered (ADR-0049 §4). An answer that is no file is never passed on.
 */
export default defineEventHandler(async (event) => {
  const { productId, attachmentId } = parseShape(signatureFileParams, getRouterParams(event));
  const { disposition } = parseShape(attachmentQuery, getQuery(event));
  const file: unknown = await callApi(event, (client, options) => client.signatureAttachmentsDownload(productId, attachmentId, disposition === undefined ? {} : { disposition }, options));
  if (!(file instanceof Blob)) throw createError({ statusCode: 502, data: { code: 'UNKNOWN' } });
  setResponseHeaders(event, {
    'content-type': file.type === '' ? 'application/octet-stream' : file.type,
    'content-length': file.size,
    'content-disposition': disposition === 'inline' ? 'inline' : 'attachment',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, no-store',
  });
  return new Uint8Array(await file.arrayBuffer());
});
