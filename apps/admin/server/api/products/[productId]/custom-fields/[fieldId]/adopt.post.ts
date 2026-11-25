import type { AdoptCustomFieldRequest } from '@tasuke/sdk';

/** ADR-0120 §2, §4: the PRODUCT_ADMIN uses a field of the organization in the product, with its default rule; using one it stopped using brings back the same entry. */
export default defineEventHandler(async (event) => {
  const { productId, fieldId } = parseShape(customFieldParams, getRouterParams(event));
  const body = parseShape<AdoptCustomFieldRequest>(adoptCustomFieldBody, (await readBody(event)) ?? {});
  await callApi(event, (client, options) => client.customFieldsAdopt(productId, fieldId, body, options));
  return noContent(event);
});
