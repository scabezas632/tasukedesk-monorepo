/** ADR-0173 §6: the connections with a monitoring tool, with how many signals of each were ignored since `ignoredSince`; the API decides who may read them. */
export default defineEventHandler((event) => {
  const query = parseShape(monitoringConnectionsQuery, getQuery(event));
  return callApi(event, (client, options) => client.monitoringConnectionsList(query, options));
});
