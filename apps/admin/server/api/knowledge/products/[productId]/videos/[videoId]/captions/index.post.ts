/** Some subtitles for a video of an article, whole (`POST /v1/knowledge/products/{productId}/videos/{videoId}/captions`, ADR-0179 §5): nobody sees them until the article that names them is published. */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  const body = parseShape(addArticleCaptionsBody, await readBody(event));
  setResponseStatus(event, 201);
  return callApi(event, (client, options) => client.articleVideosAddCaptions(productId, videoId, body, options));
});
