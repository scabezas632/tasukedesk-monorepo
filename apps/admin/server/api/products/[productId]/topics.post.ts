export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  return callApi(event, (client, options) => client.topicsAdd(productId, body, options));
});
