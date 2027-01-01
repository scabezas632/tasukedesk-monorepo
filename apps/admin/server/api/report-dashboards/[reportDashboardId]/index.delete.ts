/** A supervisor of every product deletes a dashboard (`DELETE /v1/report-dashboards/{reportDashboardId}`, ADR-0192 §8). */
export default defineEventHandler(async (event) => {
  const { reportDashboardId } = parseShape(organizationReportDashboardParams, getRouterParams(event));
  await callApi(event, (client, options) => client.organizationReportDashboardsDelete(reportDashboardId, options));
  return noContent(event);
});
