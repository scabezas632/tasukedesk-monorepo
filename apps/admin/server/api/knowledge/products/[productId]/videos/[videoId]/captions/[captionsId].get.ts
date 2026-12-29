/** What some subtitles of a video say (`GET /v1/knowledge/products/{productId}/videos/{videoId}/captions/{captionsId}`, ADR-0179 §5): for who writes in the product. */
export default defineEventHandler(async (event) => {
  const { productId, videoId, captionsId } = parseShape(articleCaptionsParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articleVideosReadCaptions(productId, videoId, captionsId, options));
});
