/** The PRODUCT_ADMIN archives a field (`POST /v1/products/{productId}/custom-fields/{fieldId}/archive`, ADR-0118 §2, §4): its rules go, its values stay on the tickets. */
export default defineEventHandler(async (event) => {
  const { productId, fieldId } = parseShape(customFieldParams, getRouterParams(event));
  await callApi(event, (client, options) => client.customFieldsArchive(productId, fieldId, options));
  return noContent(event);
});
