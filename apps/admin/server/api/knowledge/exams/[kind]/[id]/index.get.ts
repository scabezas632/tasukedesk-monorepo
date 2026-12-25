/** The exam of an article or of a learning path as its editors see it, with what is right in it and how it goes (`GET /v1/knowledge/exams/{kind}/{id}`, ADR-0170 §6). */
export default defineEventHandler((event) => {
  const { kind, id } = parseShape(examParams, getRouterParams(event));
  return callApi(event, (client, options) => client.examsRead(kind, id, options));
});
