/** ADR-0191 §5: who has their data frozen, the latest first, a page at a time. */
export default defineEventHandler((event) => {
  const query = parseShape(privacyFrozenQuery, getQuery(event));
  return callApi(event, (client, options) => client.freezesList(query, options));
});
