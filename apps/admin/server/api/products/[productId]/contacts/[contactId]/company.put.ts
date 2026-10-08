export default defineEventHandler(async (event) => {
  const { productId, contactId } = parseShape(contactParams, getRouterParams(event));
  const body = parseShape(contactCompanyBody, await readBody(event));
  await callApi(event, (client, options) => client.contactsLinkCompany(productId, contactId, body, options));
  return noContent(event);
});
