/** How the subtitles a service writes for a video are going (`GET /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation`, ADR-0179 §7): `null` when there are none on their way nor waiting. */
export default defineEventHandler((event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.captionGenerationState(productId, videoId, options));
});
