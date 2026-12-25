/** Brings an archived learning path back as a draft (`POST /v1/knowledge/learning-paths/{id}/restore`, ADR-0170 §5). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const body = parseShape(changeLearningPathBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsRestore(id, body, options));
});
