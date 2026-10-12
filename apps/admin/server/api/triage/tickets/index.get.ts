/** The triage queue (ADR-0018), URGENT first and then the longest wait, a page at a time. The API decides who may read it. */
export default defineEventHandler((event) => {
  const query = parseShape(triageListQuery, getQuery(event));
  return callApi(event, (client, options) => client.triageList(query, options));
});
