/** ADR-0079 §5: the items of a run, optionally one outcome and one reason code, a page at a time. Ids, numbers, codes and file names only (golden rule 7). */
export default defineEventHandler((event) => {
  noStore(event);
  const { id } = parseShape(zendeskRunParams, getRouterParams(event));
  const query = parseShape(zendeskItemListQuery, getQuery(event));
  return callApi(event, (client, options) => client.zendeskImportItems(id, query, options));
});
