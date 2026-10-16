/** The PRODUCT_ADMIN renames an SLA policy and replaces its targets (`PUT /v1/products/{productId}/sla/policies/{policyId}`, ADR-0060 §4): clocks that start later take them. */
export default defineEventHandler(async (event) => {
  const { productId, policyId } = parseShape(slaPolicyParams, getRouterParams(event));
  const body = parseShape(slaPolicyBody, await readBody(event));
  await callApi(event, (client, options) => client.slaPoliciesUpdate(productId, policyId, body, options));
  return noContent(event);
});
