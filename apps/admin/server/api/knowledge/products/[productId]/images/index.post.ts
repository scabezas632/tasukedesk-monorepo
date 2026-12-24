/**
 * An image for the articles of a product (`POST /v1/knowledge/products/{productId}/images`, ADR-0170 §1): one file, passed on to the API with the agent's session and without its name. The
 * API judges it by its bytes and stores a lighter copy; what it answers is the id the text names.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const file = await readImageUpload(event, { maxBytes: MAX_ARTICLE_IMAGE_BYTES, tooLarge: 'ARTICLE_IMAGE_TOO_LARGE', invalid: 'INVALID_ARTICLE_IMAGE' });
  setResponseStatus(event, 201);
  return callApi(event, (client, options) => client.articleImagesUpload(productId, { file }, options));
});
