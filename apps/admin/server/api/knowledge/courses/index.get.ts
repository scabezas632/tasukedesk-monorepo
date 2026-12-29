/** The courses of a product, archived ones included (`GET /v1/knowledge/courses`, ADR-0170 §5, §9), for whoever publishes in it. */
export default defineEventHandler((event) => {
  const query = parseShape(courseListQuery, getQuery(event));
  return callApi(event, (client, options) => client.coursesList(query, options));
});
