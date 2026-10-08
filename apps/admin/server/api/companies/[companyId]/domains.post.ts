export default defineEventHandler(async (event) => {
  const { companyId } = parseShape(companyParams, getRouterParams(event));
  const body = parseShape(companyDomainBody, await readBody(event));
  await callApi(event, (client, options) => client.companiesAddDomain(companyId, body, options));
  return noContent(event);
});
