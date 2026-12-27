/** The drafts that were discarded, a page at a time (ADR-0173 §6). */
export default defineEventHandler((event) => {
  const query = parseShape(closedBulletinsQuery, getQuery(event));
  return callApi(event, (client, options) => client.bulletinsDiscarded(query, options));
});
