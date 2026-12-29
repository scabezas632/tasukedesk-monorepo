/** Brings an archived course back as a draft (`POST /v1/knowledge/courses/{id}/restore`, ADR-0170 §5). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(courseParams, getRouterParams(event));
  const body = parseShape(changeCourseBody, await readBody(event));
  return callApi(event, (client, options) => client.coursesRestore(id, body, options));
});
