/** Takes a course away from the customers and keeps what each one completed (`POST /v1/knowledge/courses/{id}/archive`, ADR-0170 §5). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  const body = parseShape(changeCourseBody, await readBody(event));
  return callApi(event, (client, options) => client.coursesArchive(id, body, options));
});
