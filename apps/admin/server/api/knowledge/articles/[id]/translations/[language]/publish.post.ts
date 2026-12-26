/** Shows the draft of one language to the customers (`POST /v1/knowledge/articles/{id}/translations/{language}/publish`, ADR-0172 §4). */
export default defineEventHandler(async (event) => {
  const { id, language } = parseShape(articleTranslationParams, getRouterParams(event));
  const body = parseShape(publishArticleTranslationBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesPublishTranslation(id, language, body, options));
});
