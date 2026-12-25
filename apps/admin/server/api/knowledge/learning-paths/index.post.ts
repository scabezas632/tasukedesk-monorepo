/** A new learning path, a draft (`POST /v1/knowledge/learning-paths`, ADR-0170 §5): the API names the field it refuses. */
export default defineEventHandler(async (event) => {
  const body = parseShape(createLearningPathBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsCreate(body, options));
});
