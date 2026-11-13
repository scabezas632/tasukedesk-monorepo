/** ADR-0110 §1: the PRODUCT_ADMIN turns «Recibe solicitudes internas» on or off. The API decides who may. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(internalRequestSettingsBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureInternalRequests(productId, body, options));
  return noContent(event);
});
