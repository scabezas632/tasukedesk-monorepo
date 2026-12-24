/** An image of an article (`GET /v1/knowledge/products/{productId}/images/{imageId}`): the API decides who sees it. Its bytes never change, so the browser of the agent keeps it. */
export default defineEventHandler(async (event) => {
  const { productId, imageId } = parseShape(articleImageParams, getRouterParams(event));
  const file: unknown = await callApi(event, (client, options) => client.articleImagesRead(productId, imageId, options));
  return sendImage(event, file, 'private, max-age=31536000, immutable');
});
