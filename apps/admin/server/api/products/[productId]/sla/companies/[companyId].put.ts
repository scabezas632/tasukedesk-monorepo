/** The PRODUCT_ADMIN assigns a company of the organization an SLA policy of the product, or `null` for the default one (`PUT /v1/products/{productId}/sla/companies/{companyId}`, ADR-0060 §3). */
export default defineEventHandler(async (event) => {
  const { productId, companyId } = parseShape(productCompanyParams, getRouterParams(event));
  const body = parseShape(companySlaPolicyBody, await readBody(event));
  await callApi(event, (client, options) => client.slaPoliciesAssign(productId, companyId, body, options));
  return noContent(event);
});
