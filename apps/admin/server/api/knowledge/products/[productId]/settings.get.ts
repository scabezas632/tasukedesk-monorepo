/** What the product decided of its academy (`GET /v1/knowledge/products/{productId}/settings`, ADR-0170 §4), for who administers it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  return callApi(event, (client, options) => client.knowledgeProductsSettings(productId, options));
});
