/** Deletes a group that has no components (ADR-0173 §3). The API decides. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(componentEntryParams, getRouterParams(event));
  await callApi(event, (client, options) => client.serviceComponentsRemoveGroup(id, options));
  return noContent(event);
});
