/** The tickets behind a figure of a card (`GET .../report-dashboards/{reportDashboardId}/cards/{cardId}/tickets`, ADR-0192 §8), as the ticket list shows them. */
export default defineEventHandler((event) => {
  const { reportDashboardId, cardId } = parseShape(organizationReportCardParams, getRouterParams(event));
  const query = parseShape(reportCardTicketsQuery, getQuery(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsTickets(reportDashboardId, cardId, query, options));
});
