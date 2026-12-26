/** The agent has the article open to edit it in a language, and learns who else does in the same one (`PUT /v1/knowledge/articles/{id}/editing`, ADR-0170 §1, ADR-0172 §4). */
export default defineEventHandler((event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const query = parseShape(articleEditingQuery, getQuery(event));
  return callApi(event, (client, options) => client.articlesAnnounceEditing(id, query, options));
});
