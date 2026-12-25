/**
 * «Insertar artículo» (`POST /v1/knowledge/products/{productId}/article-links`, ADR-0170 §4, §8): the articles a reply may link. It changes nothing, yet it is a POST: what the agent looks
 * for may name a customer, so it stays in the body, out of every address, log and history.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(articleLinksBody, await readBody(event));
  return callApi(event, (client, options) => client.knowledgeProductsArticleLinks(productId, body, options));
});
