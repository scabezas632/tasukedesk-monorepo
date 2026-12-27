export default defineEventHandler(async (event) => {
  const body = parseShape(monitoredServicesAddBody, await readBody(event));
  await callApi(event, (client, options) => client.monitoredServicesAdd(body, options));
  return noContent(event);
});
