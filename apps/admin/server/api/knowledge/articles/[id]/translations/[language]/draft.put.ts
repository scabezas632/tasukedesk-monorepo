/** Replaces the draft of one language (`PUT /v1/knowledge/articles/{id}/translations/{language}/draft`); a 409 means somebody changed that language since the version the agent read (ADR-0172 §4). */
export default defineEventHandler(async (event) => {
  const { id, language } = parseShape(articleTranslationParams, getRouterParams(event));
  const body = parseShape(saveArticleTranslationBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesSaveTranslation(id, language, body, options));
});
