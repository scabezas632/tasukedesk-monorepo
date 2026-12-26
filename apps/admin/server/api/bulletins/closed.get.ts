/** The closed bulletins, a page at a time (ADR-0171). */
export default defineEventHandler((event) => {
  const query = parseShape(closedBulletinsQuery, getQuery(event));
  return callApi(event, (client, options) => client.bulletinsClosed(query, options));
});
