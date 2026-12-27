/** The signals of the last 7 days, a page at a time (ADR-0171). */
export default defineEventHandler((event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  const query = parseShape(monitoringSignalsQuery, getQuery(event));
  return callApi(event, (client, options) => client.monitoringConnectionsSignals(id, query, options));
});
