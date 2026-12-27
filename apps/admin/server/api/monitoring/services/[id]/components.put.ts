export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoredServiceParams, getRouterParams(event));
  const body = parseShape(monitoredServiceComponentsBody, await readBody(event));
  await callApi(event, (client, options) => client.monitoredServicesAssign(id, body, options));
  return noContent(event);
});
