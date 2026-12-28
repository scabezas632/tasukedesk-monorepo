export default defineEventHandler(async (event) => {
  const { page } = parseShape(statusPageParams, getRouterParams(event));
  const body = parseShape(statusPageSwitchBody, await readBody(event));
  await callApi(event, (client, options) => client.statusPagesTurn(page, body, options));
  return noContent(event);
});
