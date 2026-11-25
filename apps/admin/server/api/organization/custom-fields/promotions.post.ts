import type { PromoteCustomFieldToOrganizationRequest } from '@tasuke/sdk';

/** ADR-0120 §5: the tenant admin makes a field of a product the organization's, with the same id, so no ticket changes. Answers its id; the API judges the refusals. */
export default defineEventHandler(async (event) => {
  const body = parseShape<PromoteCustomFieldToOrganizationRequest>(promoteCustomFieldBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationCustomFieldsPromote(body, options));
});
