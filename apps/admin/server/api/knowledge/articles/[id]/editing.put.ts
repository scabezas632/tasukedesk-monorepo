/** The agent has the article open to edit it, and learns who else does (`PUT /v1/knowledge/articles/{id}/editing`, ADR-0170 §1). */
export default defineEventHandler((event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articlesAnnounceEditing(id, options));
});
