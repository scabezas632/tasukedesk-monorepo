/** ADR-0120 §5 «Unificar»: the products whose own field could be unified into this organization field (how many tickets, never which) and the unifications into it. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  return callApi(event, (client, options) => client.organizationCustomFieldsUnifications(fieldId, options));
});
