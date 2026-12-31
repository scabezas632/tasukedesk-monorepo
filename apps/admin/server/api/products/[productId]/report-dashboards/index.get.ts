/** The dashboards of a product the agent sees (`GET /v1/products/{productId}/report-dashboards`, ADR-0192): the API leaves out the ones above their role. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.reportDashboardsList(productId, options));
});
