/** One dashboard with the cards the agent reads (`GET /v1/products/{productId}/report-dashboards/{reportDashboardId}`, ADR-0192). */
export default defineEventHandler((event) => {
  const { productId, reportDashboardId } = parseShape(reportDashboardParams, getRouterParams(event));
  return callApi(event, (client, options) => client.reportDashboardsGet(productId, reportDashboardId, options));
});
