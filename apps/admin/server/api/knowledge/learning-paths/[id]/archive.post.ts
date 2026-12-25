/** Takes a learning path away from the customers and keeps what each one completed (`POST /v1/knowledge/learning-paths/{id}/archive`, ADR-0170 §5). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const body = parseShape(changeLearningPathBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsArchive(id, body, options));
});
