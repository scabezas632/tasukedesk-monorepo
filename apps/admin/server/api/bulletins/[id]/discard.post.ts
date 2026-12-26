/** Discards a draft. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinVersionBody, await readBody(event));
  await callApi(event, (client, options) => client.bulletinsDiscard(id, body, options));
  return noContent(event);
});
