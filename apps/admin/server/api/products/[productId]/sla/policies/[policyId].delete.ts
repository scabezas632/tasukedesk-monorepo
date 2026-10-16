/** The PRODUCT_ADMIN deletes an SLA policy (`DELETE /v1/products/{productId}/sla/policies/{policyId}`, ADR-0060 §8.2, §8.3): its companies get the default one, which is never deleted. */
export default defineEventHandler(async (event) => {
  const { productId, policyId } = parseShape(slaPolicyParams, getRouterParams(event));
  await callApi(event, (client, options) => client.slaPoliciesRemove(productId, policyId, options));
  return noContent(event);
});
