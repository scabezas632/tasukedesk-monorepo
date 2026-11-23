import type { AdoptOrganizationCustomFieldInProductsRequest } from '@tasuke/sdk';

/** ADR-0120 §2: the tenant admin adopts a field in several products at once, each hidden in its form until its administrator decides; answers the outcome per product. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  const body = parseShape<AdoptOrganizationCustomFieldInProductsRequest>(adoptOrganizationCustomFieldBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationCustomFieldsAdopt(fieldId, body, options));
});
