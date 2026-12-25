/** Saves an exam (`PUT /v1/knowledge/exams/{kind}/{id}`, ADR-0170 §6): at once for the customers when they are asked for it; a 409 means somebody changed it since the version the agent read. */
export default defineEventHandler(async (event) => {
  const { kind, id } = parseShape(examParams, getRouterParams(event));
  const body = parseShape(saveExamBody, await readBody(event));
  return callApi(event, (client, options) => client.examsSave(kind, id, body, options));
});
