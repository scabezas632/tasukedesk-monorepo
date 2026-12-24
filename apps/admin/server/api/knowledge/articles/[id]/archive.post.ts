/** Takes the article away from the customers and keeps it (`POST /v1/knowledge/articles/{id}/archive`, ADR-0170 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesArchive(id, body, options));
});
