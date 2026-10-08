export default defineEventHandler(async (event) => {
  const { productId, statusId } = parseShape(statusParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  await callApi(event, (client, options) => client.statusesRename(productId, statusId, body, options));
  return noContent(event);
});
