/** Has a service write the subtitles of a video, in the language spoken in it (`POST /v1/knowledge/products/{productId}/videos/{videoId}/caption-generation`, ADR-0179 §7). It takes minutes. */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  const body = parseShape(generateArticleCaptionsBody, await readBody(event));
  setResponseStatus(event, 202);
  return callApi(event, (client, options) => client.captionGenerationStart(productId, videoId, body, options));
});
