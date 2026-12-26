/** Reorders the groups of components (ADR-0173 §3): the complete list of ids in the new order. */
export default defineEventHandler(async (event) => {
  const body = parseShape(componentGroupOrderBody, await readBody(event));
  await callApi(event, (client, options) => client.serviceComponentsOrderGroups(body, options));
  return noContent(event);
});
