/** Where to watch a video of an article (`GET /v1/knowledge/products/{productId}/videos/{videoId}`, ADR-0170 §1): addresses for a while, so every `/api/**` answer being `no-store` (`routeRules`) matters here. */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articleVideosWatch(productId, videoId, options));
});
