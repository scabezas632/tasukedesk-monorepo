/** Throws away the changes of one language, and the whole of one never published (`POST /v1/knowledge/articles/{id}/translations/{language}/discard-draft`, ADR-0172 §4). */
export default defineEventHandler(async (event) => {
  const { id, language } = parseShape(articleTranslationParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesDiscardTranslation(id, language, body, options));
});
