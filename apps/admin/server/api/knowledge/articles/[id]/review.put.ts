/** Who is in charge of the article and when it is reviewed (`PUT /v1/knowledge/articles/{id}/review`, ADR-0170 §3). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(articleParams, getRouterParams(event));
  const body = parseShape(changeArticleReviewBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesChangeReview(id, body, options));
});
