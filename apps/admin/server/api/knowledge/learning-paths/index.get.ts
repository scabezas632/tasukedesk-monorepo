/** The paths of courses of a product, archived ones included (`GET /v1/knowledge/learning-paths`, ADR-0177 §3), for whoever publishes in it. */
export default defineEventHandler((event) => {
  const query = parseShape(learningPathListQuery, getQuery(event));
  return callApi(event, (client, options) => client.learningPathsList(query, options));
});
