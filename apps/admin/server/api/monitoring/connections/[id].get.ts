/** One connection. An API that does not know its public address says no `signalsUrl`: the tool then sends to the panel's own public origin, where `/v1` is served too. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  const connection = await callApi(event, (client, options) => client.monitoringConnectionsRead(id, options));
  return { ...connection, signalsUrl: connection.signalsUrl ?? `${panelOrigin(event)}/v1/monitoring/signals` };
});
