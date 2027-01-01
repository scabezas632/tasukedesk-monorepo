/** One dashboard of several products (`GET /v1/report-dashboards/{reportDashboardId}`, ADR-0192 §8). */
export default defineEventHandler((event) => {
  const { reportDashboardId } = parseShape(organizationReportDashboardParams, getRouterParams(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsGet(reportDashboardId, options));
});
