/** Saves a learning path (`PUT /v1/knowledge/learning-paths/{id}`, ADR-0170 §5): at once for the customers when it is published; a 409 means somebody changed it since the version the agent read. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const body = parseShape(saveLearningPathBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsChange(id, body, options));
});
