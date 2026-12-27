/** Who said «Me pasa lo mismo» of an incident, a page at a time (ADR-0173 §10): only those known in a product where the caller is help desk; the rest are a count. */
export default defineEventHandler((event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const query = parseShape(affectedContactsQuery, getQuery(event));
  return callApi(event, (client, options) => client.bulletinsAffectedContacts(id, query, options));
});
