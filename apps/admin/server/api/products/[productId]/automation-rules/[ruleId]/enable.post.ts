/** The PRODUCT_ADMIN turns a rule on (`POST /v1/products/{productId}/automation-rules/{ruleId}/enable`, ADR-0085 §7). */
export default defineEventHandler(async (event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.automationRulesEnable(productId, ruleId, options));
  return noContent(event);
});
