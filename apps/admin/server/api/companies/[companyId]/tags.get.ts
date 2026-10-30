/** The tags a company has in each product the agent holds a role in (`GET /v1/companies/{companyId}/tags`, ADR-0091 §3, §8). Read-only, for the page of the company. */
export default defineEventHandler((event) => {
  const { companyId } = parseShape(companyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.companyTagsOfCompany(companyId, options));
});
