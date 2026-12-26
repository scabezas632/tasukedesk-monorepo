/** The title and the components of a published bulletin. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinChangeBody, await readBody(event));
  return callApi(event, (client, options) => client.bulletinsChange(id, body, options));
});
