/** The figures of a card between two days of the product (`GET .../report-dashboards/{reportDashboardId}/cards/{cardId}/result`, ADR-0192 §5). */
export default defineEventHandler((event) => {
  const { productId, reportDashboardId, cardId } = parseShape(reportCardParams, getRouterParams(event));
  const query = parseShape(reportCardResultQuery, getQuery(event));
  return callApi(event, (client, options) => client.reportDashboardsResult(productId, reportDashboardId, cardId, query, options));
});
