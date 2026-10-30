/** The PRODUCT_ADMIN sets the whole set of tags a company has in the product (`PUT /v1/products/{productId}/company-tags/{companyId}`, ADR-0091 §3); answers that set. */
export default defineEventHandler(async (event) => {
  const { productId, companyId } = parseShape(productCompanyParams, getRouterParams(event));
  const body = parseShape(companyTagsBody, await readBody(event));
  return callApi(event, (client, options) => client.companyTagsSet(productId, companyId, body, options));
});
