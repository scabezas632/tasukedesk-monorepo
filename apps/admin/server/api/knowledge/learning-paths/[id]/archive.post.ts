/** Takes a path away from the customers and keeps who finished it (`POST /v1/knowledge/learning-paths/{id}/archive`, ADR-0177 §3). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsArchive(id, body, options));
});
