/** Shows a path to the customers (`POST /v1/knowledge/learning-paths/{id}/publish`, ADR-0177 §3). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsPublish(id, body, options));
});
