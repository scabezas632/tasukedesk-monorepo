import type { UpdateAutomationRuleRequest } from '@tasuke/sdk';

/** The PRODUCT_ADMIN replaces a rule's definition (`PUT /v1/products/{productId}/automation-rules/{ruleId}`, ADR-0085 §7). */
export default defineEventHandler(async (event) => {
  const { productId, ruleId } = parseShape(automationRuleParams, getRouterParams(event));
  const body = parseShape(updateAutomationRuleBody, await readBody(event)) as UpdateAutomationRuleRequest;
  return callApi(event, (client, options) => client.automationRulesUpdate(productId, ruleId, body, options));
});
