/** The custom field catalog of the product (`GET /v1/products/{productId}/custom-fields`, ADR-0118 §2): every agent with a role in it reads the fields, archived ones included, and the rules its topics fix. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.customFieldsRead(productId, options));
});
