export default defineEventHandler(async (event) => {
  const { id } = parseShape(monitoredServiceParams, getRouterParams(event));
  await callApi(event, (client, options) => client.monitoredServicesRemove(id, options));
  return noContent(event);
});
