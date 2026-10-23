/** ADR-0079 §4: asks an active run to cancel; its next batch closes it, keeping what was imported. */
export default defineEventHandler((event) => {
  noStore(event);
  const { id } = parseShape(zendeskRunParams, getRouterParams(event));
  return callApi(event, (client, options) => client.zendeskImportCancel(id, options));
});
