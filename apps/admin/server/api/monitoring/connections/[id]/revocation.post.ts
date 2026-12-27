export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  await callApi(event, (client, options) => client.monitoringConnectionsRevoke(id, options));
  return noContent(event);
});
