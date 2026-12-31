/** A supervisor deletes a dashboard (`DELETE /v1/products/{productId}/report-dashboards/{reportDashboardId}`, ADR-0192). */
export default defineEventHandler(async (event) => {
  const { productId, reportDashboardId } = parseShape(reportDashboardParams, getRouterParams(event));
  await callApi(event, (client, options) => client.reportDashboardsDelete(productId, reportDashboardId, options));
  return noContent(event);
});
