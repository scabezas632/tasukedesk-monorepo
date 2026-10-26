/** One automation rule (`GET /v1/products/{productId}/automation-rules/{ruleId}`, ADR-0085 §7). */
export default defineEventHandler((event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  return callApi(event, (client, options) => client.automationRulesRead(productId, ruleId, options));
});
