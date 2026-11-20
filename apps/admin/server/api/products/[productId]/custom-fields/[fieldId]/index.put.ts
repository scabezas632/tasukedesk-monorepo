import type { ChangeCustomFieldRequest } from '@tasuke/sdk';

/** The PRODUCT_ADMIN replaces the editable part of a field (`PUT /v1/products/{productId}/custom-fields/{fieldId}`, ADR-0118 §2): never its key, type or fill. */
export default defineEventHandler(async (event) => {
  const { productId, fieldId } = parseShape(customFieldParams, getRouterParams(event));
  const body = parseShape<ChangeCustomFieldRequest>(changeCustomFieldBody, await readBody(event));
  await callApi(event, (client, options) => client.customFieldsChange(productId, fieldId, body, options));
  return noContent(event);
});
