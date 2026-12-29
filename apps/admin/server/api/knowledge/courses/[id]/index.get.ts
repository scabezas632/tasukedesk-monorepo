/** One course as its editors see it (`GET /v1/knowledge/courses/{id}`, ADR-0170 §5). */
export default defineEventHandler((event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  return callApi(event, (client, options) => client.coursesRead(id, options));
});
