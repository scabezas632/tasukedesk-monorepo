/** The topics an article of the product may have (`GET /v1/knowledge/products/{productId}/topics`): whoever has no role in Desk reads them nowhere else. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  return callApi(event, (client, options) => client.knowledgeProductsTopics(productId, options));
});
