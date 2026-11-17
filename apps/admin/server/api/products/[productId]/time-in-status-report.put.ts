/** The PRODUCT_ADMIN chooses the least role that sees the time in status report (`PUT /v1/products/{productId}/time-in-status-report`, ADR-0114). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(timeInStatusReportBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureTimeInStatusReport(productId, body, options));
  return noContent(event);
});
