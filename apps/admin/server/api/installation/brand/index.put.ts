/** Replaces the brand of the organization (`PUT /v1/installation/brand`, ADR-0163 §1, §4): colours and radius; an option left out inherits. Contrast is never a refusal (ADR-0119). Answers the new view. */
export default defineEventHandler(async (event) => {
  const body = parseShape(brandBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationBrandConfigure(body, options));
});
