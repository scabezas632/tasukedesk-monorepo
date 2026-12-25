/** Shows the draft to the customers (`POST /v1/knowledge/articles/{id}/publish`, ADR-0170 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(publishArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesPublish(id, body, options));
});
