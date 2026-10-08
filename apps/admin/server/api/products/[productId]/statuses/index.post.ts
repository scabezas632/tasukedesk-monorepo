export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(addStatusBody, await readBody(event));
  return callApi(event, (client, options) => client.statusesAdd(productId, body, options));
});
