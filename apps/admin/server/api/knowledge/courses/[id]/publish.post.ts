/** Shows a course to the customers (`POST /v1/knowledge/courses/{id}/publish`, ADR-0170 §5). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  const body = parseShape(changeCourseBody, await readBody(event));
  return callApi(event, (client, options) => client.coursesPublish(id, body, options));
});
