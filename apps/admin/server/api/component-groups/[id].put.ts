/** Renames a group of components and says where it is seen (ADR-0173 §3). Only the shape is checked here; the rest is the API's to say. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(componentEntryParams, getRouterParams(event));
  const body = parseShape(componentGroupChangeBody, await readBody(event));
  await callApi(event, (client, options) => client.serviceComponentsChangeGroup(id, body, options));
  return noContent(event);
});
