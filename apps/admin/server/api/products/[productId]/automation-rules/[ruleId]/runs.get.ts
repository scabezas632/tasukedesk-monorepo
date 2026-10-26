/** A page of a rule's run history (`GET /v1/products/{productId}/automation-rules/{ruleId}/runs`, ADR-0085 §7). */
export default defineEventHandler((event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  const query = parseShape(automationRuleRunsQuery, getQuery(event));
  return callApi(event, (client, options) => client.automationRulesRuns(productId, ruleId, query, options));
});
