/** The signature's own files (`GET /v1/products/{productId}/reply-settings/signature-attachments`, ADR-0087 §5): the PRODUCT_ADMIN lists them; the API decides who may. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.signatureAttachmentsList(productId, options));
});
