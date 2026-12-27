/** Joins drafts in this bulletin, which stays with their alerts. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinJoinBody, await readBody(event));
  await callApi(event, (client, options) => client.bulletinsJoin(id, body, options));
  return noContent(event);
});
