/** The SLA policy a company has in each product of the agent (`GET /v1/companies/{companyId}/sla-policies`, ADR-0060 §6): the assigned one, or the default. Read-only, for the page of the company. */
export default defineEventHandler((event) => {
  const { companyId } = parseShape(companyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.slaPoliciesOfCompany(companyId, options));
});
