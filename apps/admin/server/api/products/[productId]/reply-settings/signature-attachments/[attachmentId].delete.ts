/**
 * Takes a file out of the signature (`DELETE /v1/products/{productId}/reply-settings/signature-attachments/{attachmentId}`, ADR-0087 §5). One the template still
 * shows is refused (422 `INVALID_REPLY_SETTINGS`, reason `ATTACHMENT_IN_USE`) and forwarded as it is, so the panel says why.
 */
export default defineEventHandler(async (event) => {
  const { productId, attachmentId } = parseShape(signatureFileParams, getRouterParams(event));
  await callApi(event, (client, options) => client.signatureAttachmentsRemove(productId, attachmentId, options));
  return noContent(event);
});
