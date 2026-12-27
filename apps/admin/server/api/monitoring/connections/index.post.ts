/** Connects a monitoring tool. The answer carries the key, which exists ONLY here; every `/api/**` answer is `no-store` (`routeRules`), and a test pins it for this route. */
export default defineEventHandler(async (event) => {
  const body = parseShape(monitoringConnectionAddBody, await readBody(event));
  const created = await callApi(event, (client, options) => client.monitoringConnectionsCreate(body, options));
  setResponseStatus(event, 201);
  return created;
});
