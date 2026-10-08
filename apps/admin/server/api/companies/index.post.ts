export default defineEventHandler(async (event) => {
  const body = parseShape(companyBody, await readBody(event));
  return callApi(event, (client, options) => client.companiesCreate(body, options));
});
