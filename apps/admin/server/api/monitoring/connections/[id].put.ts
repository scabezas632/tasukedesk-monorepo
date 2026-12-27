export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  const body = parseShape(monitoringConnectionChangeBody, await readBody(event));
  await callApi(event, (client, options) => client.monitoringConnectionsChange(id, body, options));
  return noContent(event);
});
