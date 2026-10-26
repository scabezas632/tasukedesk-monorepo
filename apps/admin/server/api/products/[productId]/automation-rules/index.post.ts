import type { CreateAutomationRuleRequest } from '@tasuke/sdk';

/** The PRODUCT_ADMIN adds a rule (`POST /v1/products/{productId}/automation-rules`, ADR-0085 §7); the API judges the definition. Answers its id. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(createAutomationRuleBody, await readBody(event)) as CreateAutomationRuleRequest;
  return callApi(event, (client, options) => client.automationRulesCreate(productId, body, options));
});
