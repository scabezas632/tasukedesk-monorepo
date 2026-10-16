/** The PRODUCT_ADMIN adds an SLA policy (`POST /v1/products/{productId}/sla/policies`, ADR-0060 §1); the API judges the name, the limit of 20 and the targets. Answers its id. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(slaPolicyBody, await readBody(event));
  return callApi(event, (client, options) => client.slaPoliciesCreate(productId, body, options));
});
