export default defineEventHandler(async (event) => {
  const { page } = parseShape(statusPageParams, getRouterParams(event));
  const body = parseShape(statusPageAddressBody, await readBody(event));
  await callApi(event, (client, options) => client.statusPagesMove(page, body, options));
  return noContent(event);
});
