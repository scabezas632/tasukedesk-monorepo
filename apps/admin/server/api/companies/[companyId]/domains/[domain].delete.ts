export default defineEventHandler(async (event) => {
  const { companyId, domain } = parseShape(companyDomainParams, getRouterParams(event));
  await callApi(event, (client, options) => client.companiesRemoveDomain(companyId, domain, options));
  return noContent(event);
});
