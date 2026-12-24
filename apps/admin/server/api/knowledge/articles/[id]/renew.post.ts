/** What the customers read is still valid (`POST /v1/knowledge/articles/{id}/renew`, ADR-0170 §3): nothing is published. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesRenew(id, body, options));
});
