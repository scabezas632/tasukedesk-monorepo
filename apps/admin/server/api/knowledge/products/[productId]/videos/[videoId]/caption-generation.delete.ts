/** Cancels the subtitles being written for a video, or discards those that wait (`DELETE /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation`, ADR-0179 §7). */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  await callApi(event, (client, options) => client.captionGenerationRemove(productId, videoId, options));
  return noContent(event);
});
