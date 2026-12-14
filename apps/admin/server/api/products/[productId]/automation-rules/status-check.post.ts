/** Whether the status action of a rule, saved or not, works in the current version of the flow (`POST /v1/products/{productId}/automation-rules/status-check`, ADR-0144 §4). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(checkAutomationStatusBody, await readBody(event));
  return callApi(event, (client, options) => client.automationRulesCheckStatus(productId, body, options));
});
