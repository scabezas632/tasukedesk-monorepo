/** The figures of a card between two days (`GET .../report-dashboards/{reportDashboardId}/cards/{cardId}/result`, ADR-0192 §8), in the time zone of the first product. */
export default defineEventHandler((event) => {
  const { reportDashboardId, cardId } = parseShape(organizationReportCardParams, getRouterParams(event));
  const query = parseShape(reportCardResultQuery, getQuery(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsResult(reportDashboardId, cardId, query, options));
});
