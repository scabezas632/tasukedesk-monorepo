export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(defaultStatusBody, await readBody(event));
  await callApi(event, (client, options) => client.statusesSetDefault(productId, body, options));
  return noContent(event);
});
