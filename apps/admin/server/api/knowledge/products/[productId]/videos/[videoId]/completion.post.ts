/** Every version of a video was sent (`POST /v1/knowledge/products/{productId}/videos/{videoId}/completion`, ADR-0170 §1): the API looks at what arrived before an article may show it. */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  await callApi(event, (client, options) => client.articleVideosComplete(productId, videoId, options));
  return noContent(event);
});
