/** A new path, a draft (`POST /v1/knowledge/learning-paths`, ADR-0177 §3): the API names the field it refuses. */
export default defineEventHandler(async (event) => {
  const body = parseShape(createLearningPathBody, await readBody(event));
  return callApi(event, (client, options) => client.learningPathsCreate(body, options));
});
