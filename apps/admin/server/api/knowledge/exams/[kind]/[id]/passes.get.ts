/** Who passed an exam, the last one first (`GET /v1/knowledge/exams/{kind}/{id}/passes`, ADR-0170 §9). */
export default defineEventHandler((event) => {
  const { kind, id } = parseShape(examParams, getRouterParams(event));
  const query = parseShape(completerListQuery, getQuery(event));
  return callApi(event, (client, options) => client.examsPasses(kind, id, query, options));
});
