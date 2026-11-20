/** The PRODUCT_ADMIN restores an archived field (`POST /v1/products/{productId}/custom-fields/{fieldId}/restore`, ADR-0118 §2), within the limit of active fields. */
export default defineEventHandler(async (event) => {
  const { productId, fieldId } = parseShape(customFieldParams, getRouterParams(event));
  await callApi(event, (client, options) => client.customFieldsRestore(productId, fieldId, options));
  return noContent(event);
});
