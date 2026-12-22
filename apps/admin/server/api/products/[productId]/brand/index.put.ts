/** Replaces the brand of a product (`PUT /v1/products/{productId}/brand`, ADR-0163 §1, §4): colours and radius; an option left out inherits. Contrast is never a refusal (ADR-0119). Answers the new view. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(brandBody, await readBody(event));
  return callApi(event, (client, options) => client.productBrandConfigure(productId, body, options));
});
