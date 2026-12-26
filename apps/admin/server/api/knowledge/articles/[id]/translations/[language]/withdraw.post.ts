/** Takes one language away from the customers, who read the original again (`POST /v1/knowledge/articles/{id}/translations/{language}/withdraw`, ADR-0172 §1). */
export default defineEventHandler(async (event) => {
  const { id, language } = parseShape(articleTranslationParams, getRouterParams(event));
  const body = parseShape(changeArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesWithdrawTranslation(id, language, body, options));
});
