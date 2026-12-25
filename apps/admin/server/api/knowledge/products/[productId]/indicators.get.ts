/** How the articles offered before a ticket did in a period (`GET /v1/knowledge/products/{productId}/indicators`, ADR-0170 §4), for who publishes them. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const query = parseShape(articleIndicatorsQuery, getQuery(event));
  return callApi(event, (client, options) => client.knowledgeProductsIndicators(productId, query, options));
});
