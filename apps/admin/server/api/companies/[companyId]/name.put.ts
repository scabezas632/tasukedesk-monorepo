export default defineEventHandler(async (event) => {
  const { companyId } = parseShape(companyParams, getRouterParams(event));
  const body = parseShape(companyBody, await readBody(event));
  await callApi(event, (client, options) => client.companiesRename(companyId, body, options));
  return noContent(event);
});
