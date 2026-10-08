export default defineEventHandler((event) => {
  const { companyId } = parseShape(companyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.companiesRead(companyId, options));
});
