/** One article with its text (`GET /v1/knowledge/articles/{id}`). */
export default defineEventHandler((event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articlesRead(id, options));
});
