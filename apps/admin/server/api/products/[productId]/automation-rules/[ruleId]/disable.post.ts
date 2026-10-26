/** The PRODUCT_ADMIN turns a rule off (`POST /v1/products/{productId}/automation-rules/{ruleId}/disable`, ADR-0085 §7). */
export default defineEventHandler(async (event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.automationRulesDisable(productId, ruleId, options));
  return noContent(event);
});
