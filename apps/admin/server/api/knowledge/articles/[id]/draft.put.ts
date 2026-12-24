/** Replaces the draft (`PUT /v1/knowledge/articles/{id}/draft`); a 409 means somebody changed the article since the version the agent read (ADR-0170 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(saveArticleDraftBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesSaveDraft(id, body, options));
});
