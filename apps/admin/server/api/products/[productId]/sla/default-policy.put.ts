/** The PRODUCT_ADMIN marks the default SLA policy (`PUT /v1/products/{productId}/sla/default-policy`, ADR-0060 §8.7): the companies without an assignment get it. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(defaultSlaPolicyBody, await readBody(event));
  await callApi(event, (client, options) => client.slaPoliciesSetDefault(productId, body, options));
  return noContent(event);
});
