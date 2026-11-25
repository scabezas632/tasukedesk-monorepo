import type { RequestCustomFieldUnificationRequest } from '@tasuke/sdk';

/** ADR-0120 §5 «Unificar»: the tenant admin unifies a product's own field into this organization field; a background task does it. The API judges the refusals. */
export default defineEventHandler(async (event) => {
  const { fieldId } = parseShape(organizationCustomFieldParams, getRouterParams(event));
  const body = parseShape<RequestCustomFieldUnificationRequest>(unifyCustomFieldBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationCustomFieldsUnify(fieldId, body, options));
});
