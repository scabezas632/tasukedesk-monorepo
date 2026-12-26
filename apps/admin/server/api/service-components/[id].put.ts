/** Changes a component (ADR-0173 §3). Only the shape is checked here; the rest is the API's to say. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(componentEntryParams, getRouterParams(event));
  const body = parseShape(serviceComponentChangeBody, await readBody(event));
  await callApi(event, (client, options) => client.serviceComponentsChangeComponent(id, body, options));
  return noContent(event);
});
