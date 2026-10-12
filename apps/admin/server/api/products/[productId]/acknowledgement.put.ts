/** The PRODUCT_ADMIN turns the acknowledgement of new e-mail tickets on or off and writes its template (`PUT /v1/products/{productId}/acknowledgement`, ADR-0050). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(acknowledgementBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureAcknowledgement(productId, body, options));
  return noContent(event);
});
