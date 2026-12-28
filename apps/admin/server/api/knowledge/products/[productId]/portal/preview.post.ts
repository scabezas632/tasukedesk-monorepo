/** ADR-0176 §3, «Una vista previa»: the welcome as the API draws it with what is being written. It saves nothing. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(academyPortalPreviewBody, await readBody(event));
  return pagePreview(event, await callApi(event, (client, options) => client.academyPortalsPreviewOfProduct(productId, body, options)));
});
