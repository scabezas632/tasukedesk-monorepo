/** Who completed a learning path, the last one first (`GET /v1/knowledge/learning-paths/{id}/completions`, ADR-0170 §9). */
export default defineEventHandler((event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  const query = parseShape(completerListQuery, getQuery(event));
  return callApi(event, (client, options) => client.learningPathsCompletions(id, query, options));
});
