/** A new draft (`POST /v1/knowledge/articles`, ADR-0170 §1): the API decides who writes in that product and names the field it refuses. */
export default defineEventHandler(async (event) => {
  const body = parseShape(createArticleBody, await readBody(event));
  return callApi(event, (client, options) => client.articlesCreate(body, options));
});
