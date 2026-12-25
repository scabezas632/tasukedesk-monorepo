/** Where the browser sends one version of a video (`POST /v1/knowledge/products/{productId}/videos/{videoId}/uploads`, ADR-0170 §1), asked for right before sending it: an address does not last. */
export default defineEventHandler(async (event) => {
  const { productId, videoId } = parseShape(articleVideoParams, getRouterParams(event));
  const body = parseShape(uploadArticleVideoBody, await readBody(event));
  return callApi(event, (client, options) => client.articleVideosUpload(productId, videoId, body, options));
});
