/** ADR-0079 §5: one run of the organization. */
export default defineEventHandler((event) => {
  noStore(event);
  const { id } = parseShape(zendeskRunParams, getRouterParams(event));
  return callApi(event, (client, options) => client.zendeskImportRun(id, options));
});
