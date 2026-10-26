/** The PRODUCT_ADMIN deletes a rule (`DELETE /v1/products/{productId}/automation-rules/{ruleId}`, ADR-0085 §7). */
export default defineEventHandler(async (event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.automationRulesDelete(productId, ruleId, options));
  return noContent(event);
});
