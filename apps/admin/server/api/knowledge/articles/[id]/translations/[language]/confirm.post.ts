/** «Sigue al día»: what changed in the original leaves this language as it is (`POST /v1/knowledge/articles/{id}/translations/{language}/confirm`, ADR-0172 §4). */
export default defineEventHandler(async (event) => {
  const { id, language } = parseShape(articleTranslationParams, getRouterParams(event));
  const body = parseShape(confirmArticleTranslationBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesConfirmTranslation(id, language, body, options));
});
