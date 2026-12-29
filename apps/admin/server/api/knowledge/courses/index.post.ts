/** A new course, a draft (`POST /v1/knowledge/courses`, ADR-0170 §5): the API names the field it refuses. */
export default defineEventHandler(async (event) => {
  const body = parseShape(createCourseBody, await readBody(event));
  return callApi(event, (client, options) => client.coursesCreate(body, options));
});
