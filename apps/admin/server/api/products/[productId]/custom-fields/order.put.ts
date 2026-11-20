/** The PRODUCT_ADMIN orders the active fields of the form (`PUT /v1/products/{productId}/custom-fields/order`, ADR-0118 §9). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(reorderCustomFieldsBody, await readBody(event));
  await callApi(event, (client, options) => client.customFieldsReorder(productId, body, options));
  return noContent(event);
});
