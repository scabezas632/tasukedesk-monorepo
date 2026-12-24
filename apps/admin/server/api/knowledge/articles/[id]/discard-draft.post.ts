/** Throws away the changes that were not published (`POST /v1/knowledge/articles/{id}/discard-draft`, ADR-0170 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesDiscardDraft(id, body, options));
});
