/** One more update; «Resuelto» closes the incident. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinPostBody, await readBody(event));
  return callApi(event, (client, options) => client.bulletinsPost(id, body, options));
});
