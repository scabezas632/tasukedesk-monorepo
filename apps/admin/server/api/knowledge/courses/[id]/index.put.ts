/** Saves a course (`PUT /v1/knowledge/courses/{id}`, ADR-0170 §5): at once for the customers when it is published; a 409 means somebody changed it since the version the agent read. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  const body = parseShape(saveCourseBody, await readBody(event));
  return callApi(event, (client, options) => client.coursesChange(id, body, options));
});
