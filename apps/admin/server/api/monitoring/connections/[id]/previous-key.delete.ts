/** `keyPrefix` names the key that stays, so that one copied a moment ago is not ended when somebody changed it meanwhile. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  const query = parseShape(monitoringSeenKey, getQuery(event));
  await callApi(event, (client, options) => client.monitoringConnectionsDropPreviousKey(id, query, options));
  return noContent(event);
});
