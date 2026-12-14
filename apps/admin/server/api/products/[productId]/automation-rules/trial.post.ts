/** What a rule, saved or not, would do to a ticket, which stays as it is (`POST /v1/products/{productId}/automation-rules/trial`, ADR-0148). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(tryAutomationRuleBody, await readBody(event));
  return callApi(event, (client, options) => client.automationRulesTrial(productId, body, options));
});
