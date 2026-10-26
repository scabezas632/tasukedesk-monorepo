/** The PRODUCT_ADMIN reorders the rules (`POST /v1/products/{productId}/automation-rules/reorder`, ADR-0085 §4, §7). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(reorderAutomationRulesBody, await readBody(event));
  return callApi(event, (client, options) => client.automationRulesReorder(productId, body, options));
});
