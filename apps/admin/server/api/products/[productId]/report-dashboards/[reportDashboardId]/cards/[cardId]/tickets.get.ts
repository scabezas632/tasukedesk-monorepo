/** The tickets behind a figure of a card (`GET .../report-dashboards/{reportDashboardId}/cards/{cardId}/tickets`, ADR-0192 §6), as the ticket list shows them. */
export default defineEventHandler((event) => {
  const { productId, reportDashboardId, cardId } = parseShape(reportCardParams, getRouterParams(event));
  const query = parseShape(reportCardTicketsQuery, getQuery(event));
  return callApi(event, (client, options) => client.reportDashboardsTickets(productId, reportDashboardId, cardId, query, options));
});
