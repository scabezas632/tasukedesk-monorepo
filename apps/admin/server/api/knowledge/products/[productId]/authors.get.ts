/** Who may be in charge of an article of the product (`GET /v1/knowledge/products/{productId}/authors`, ADR-0170 §3), for its editors. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  return callApi(event, (client, options) => client.knowledgeProductsAuthors(productId, options));
});
