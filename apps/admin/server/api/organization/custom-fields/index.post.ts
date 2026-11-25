import type { AddOrganizationCustomFieldRequest } from '@tasuke/sdk';

/** ADR-0120 §1, §6: the tenant admin adds a field of the organization; the API judges its key (unique among active and archived), the limit of 30 and its kind. Answers its id. */
export default defineEventHandler(async (event) => {
  const body = parseShape<AddOrganizationCustomFieldRequest>(addOrganizationCustomFieldBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationCustomFieldsAdd(body, options));
});
