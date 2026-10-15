/** The PRODUCT_ADMIN replaces the whole SLA of the product (`PUT /v1/products/{productId}/sla`, ADR-0058); the API judges the calendar and the levels (INVALID_SLA_SETTINGS). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(slaBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureSla(productId, body, options));
  return noContent(event);
});
