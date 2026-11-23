/** ADR-0120 §7: the tenant admin restores a field, within the limit of 30; no product uses it again until it adopts it. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  await callApi(event, (client, options) => client.organizationCustomFieldsRestore(fieldId, options));
  return noContent(event);
});
