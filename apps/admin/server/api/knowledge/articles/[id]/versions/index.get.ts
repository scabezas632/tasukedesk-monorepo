/** What was published of an article, the last one first (`GET /v1/knowledge/articles/{id}/versions`). */
export default defineEventHandler((event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articlesVersions(id, options));
});
