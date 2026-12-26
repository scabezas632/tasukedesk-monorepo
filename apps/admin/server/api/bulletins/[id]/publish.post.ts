/** Publishes a draft: from then on its customers see it. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinVersionBody, await readBody(event));
  return callApi(event, (client, options) => client.bulletinsPublish(id, body, options));
});
