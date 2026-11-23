import type { ChangeOrganizationCustomFieldRequest } from '@tasuke/sdk';

/** ADR-0120 §3: the tenant admin replaces the shared part of a field (name, help, fixed options), which every adopting product reads at once. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  const body = parseShape<ChangeOrganizationCustomFieldRequest>(changeOrganizationCustomFieldBody, await readBody(event));
  await callApi(event, (client, options) => client.organizationCustomFieldsChange(fieldId, body, options));
  return noContent(event);
});
