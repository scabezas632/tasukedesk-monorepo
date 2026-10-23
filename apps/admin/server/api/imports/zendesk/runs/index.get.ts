/** ADR-0079 §5: the runs of the organization, newest first, a page at a time. */
export default defineEventHandler((event) => {
  noStore(event);
  const query = parseShape(zendeskRunListQuery, getQuery(event));
  return callApi(event, (client, options) => client.zendeskImportRuns(query, options));
});
