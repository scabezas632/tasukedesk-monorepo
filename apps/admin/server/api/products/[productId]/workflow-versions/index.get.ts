/** The published versions of the workflow of a product, newest first, a page at a time: the history the editor starts from and the screen lists. Any member of the product may read it (ADR-0038). */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const query = parseShape(versionListQuery, getQuery(event));
  return callApi(event, (client, options) => client.workflowsList(productId, query, options));
});
