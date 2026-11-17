/** The least role that sees the time in status report of a product (`GET /v1/products/{productId}/time-in-status-report`, ADR-0114): any agent with a role in it reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsTimeInStatusReport(productId, options));
});
