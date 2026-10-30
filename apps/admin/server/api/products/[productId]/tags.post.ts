/** A PRODUCT_ADMIN adds a tag to the catalog of the product (`POST /v1/products/{productId}/tags`, ADR-0091 §1); answers its id. A taken name (409 `TAG_NAME_TAKEN`) is forwarded as is. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(addTagBody, await readBody(event));
  return callApi(event, (client, options) => client.tagsAdd(productId, body, options));
});
