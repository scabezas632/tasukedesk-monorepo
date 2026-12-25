/**
 * A video for the articles of a product (`POST /v1/knowledge/products/{productId}/videos`, ADR-0170 §1): what its versions measure, once the browser has them ready. No file passes here: each
 * one goes from the browser to where the videos are kept, with the address of `uploads`.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(startArticleVideoBody, await readBody(event));
  setResponseStatus(event, 201);
  return callApi(event, (client, options) => client.articleVideosStart(productId, body, options));
});
