/** The agent closed the article (`DELETE /v1/knowledge/articles/{id}/editing`). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.articlesLeaveEditing(id, options));
  return noContent(event);
});
