export default defineEventHandler(async (event) => {
  const { productId, statusId } = parseShape(statusParams, getRouterParams(event));
  await callApi(event, (client, options) => client.statusesArchive(productId, statusId, options));
  return noContent(event);
});
