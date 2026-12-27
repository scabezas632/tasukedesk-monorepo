/** A new key, in full only in this answer (`no-store`, as every `/api/**`). `keyPrefix` names the key being changed, so that one changed meanwhile is not ended unnoticed. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoringConnectionParams, getRouterParams(event));
  const body = parseShape(monitoringSeenKey, await readBody(event));
  const rotated = await callApi(event, (client, options) => client.monitoringConnectionsRotateKey(id, body, options));
  setResponseStatus(event, 201);
  return rotated;
});
