/** ADR-0191 §1: the open requests by their deadline, or the closed ones from the last, a page at a time. The API decides who may read them. */
export default defineEventHandler((event) => {
  const query = parseShape(privacyRequestsQuery, getQuery(event));
  return callApi(event, (client, options) => client.personalDataRequestsList(query, options));
});
