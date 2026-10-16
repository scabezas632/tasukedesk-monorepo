export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  await callApi(event, (client, options) => client.productsRename(productId, body, options));
  return noContent(event);
});
