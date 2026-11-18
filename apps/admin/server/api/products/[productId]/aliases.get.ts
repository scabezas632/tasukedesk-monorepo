/**
 * ADR-0116 §14, §15: the aliases of the product groups that point at the product (`GET /v1/products/{productId}/aliases`), each with its group and whether it is offered
 * now, for the rule editor's alias condition and the report filters. The API decides who reads them (every member of the product).
 */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productAliasesList(productId, options));
});
