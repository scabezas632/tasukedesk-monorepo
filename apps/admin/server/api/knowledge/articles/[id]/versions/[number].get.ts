/** One published version with its text (`GET /v1/knowledge/articles/{id}/versions/{number}`). */
export default defineEventHandler((event) => {
  const { id, number } = parseShape(articleVersionParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articlesVersion(id, number, options));
});
