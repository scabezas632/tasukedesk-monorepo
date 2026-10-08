export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(customerIdentityBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureIdentity(productId, body, options));
  return noContent(event);
});
