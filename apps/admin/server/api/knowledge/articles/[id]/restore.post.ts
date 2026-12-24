/** Brings an archived article back as a draft (`POST /v1/knowledge/articles/{id}/restore`, ADR-0170 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesRestore(id, body, options));
});
