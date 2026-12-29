/** One path as its editors see it (`GET /v1/knowledge/learning-paths/{id}`, ADR-0177 §3). */
export default defineEventHandler((event) => {
  const { id } = parseShape(learningPathParams, getRouterParams(event));
  return callApi(event, (client, options) => client.learningPathsRead(id, options));
});
