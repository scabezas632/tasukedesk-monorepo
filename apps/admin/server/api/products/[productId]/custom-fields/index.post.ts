import type { AddCustomFieldRequest } from '@tasuke/sdk';

/** The PRODUCT_ADMIN adds a field (`POST /v1/products/{productId}/custom-fields`, ADR-0118 §2); the API judges its key, the limit and its condition. Answers its id. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape<AddCustomFieldRequest>(addCustomFieldBody, await readBody(event));
  return callApi(event, (client, options) => client.customFieldsAdd(productId, body, options));
});
