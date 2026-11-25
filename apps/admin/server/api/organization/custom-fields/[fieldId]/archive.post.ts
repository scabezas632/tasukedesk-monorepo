/** ADR-0120 §7: the tenant admin archives a field and, with it, the entry of every product that adopted it; a 409 names the products where it still controls a field. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  await callApi(event, (client, options) => client.organizationCustomFieldsArchive(fieldId, options));
  return noContent(event);
});
