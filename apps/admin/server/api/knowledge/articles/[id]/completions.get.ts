/** Who completed an article, the last one first (`GET /v1/knowledge/articles/{id}/completions`, ADR-0170 §9), for whoever publishes in its product. */
export default defineEventHandler((event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const query = parseShape(completerListQuery, getQuery(event));
  return callApi(event, (client, options) => client.articlesCompletions(id, query, options));
});
