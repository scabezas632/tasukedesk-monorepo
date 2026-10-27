/** The id and name of each automation rule of the product (`GET /v1/products/{productId}/automation-rules/labels`, ADR-0085 §5). */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.automationRulesLabels(productId, options));
});
