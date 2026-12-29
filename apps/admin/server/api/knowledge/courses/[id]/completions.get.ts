/** Who completed a course, the last one first (`GET /v1/knowledge/courses/{id}/completions`, ADR-0170 §9). */
export default defineEventHandler((event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  const query = parseShape(completerListQuery, getQuery(event));
  return callApi(event, (client, options) => client.coursesCompletions(id, query, options));
});
