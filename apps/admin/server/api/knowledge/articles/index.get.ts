/** The articles of a product (`GET /v1/knowledge/articles`, ADR-0170 §9): all of them for whoever writes, the published ones for whoever reads. */
export default defineEventHandler((event) => {
  const query = parseShape(articleListQuery, getQuery(event));
  return callApi(event, (client, options) => client.articlesList(query, options));
});
