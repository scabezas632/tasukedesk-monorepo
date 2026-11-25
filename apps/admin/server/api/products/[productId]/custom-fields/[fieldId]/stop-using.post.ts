/** ADR-0120 §7: the PRODUCT_ADMIN stops using a field of the organization: only the product's entry is archived and its topic rules go; the other products keep it. */
export default defineEventHandler(async (event) => {
  const { productId, fieldId } = parseShape(customFieldParams, getRouterParams(event));
  await callApi(event, (client, options) => client.customFieldsStopUsing(productId, fieldId, options));
  return noContent(event);
});
