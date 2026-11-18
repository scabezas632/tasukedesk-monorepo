export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  await callApi(event, (client, options) => client.productGroupsRename(groupId, body, options));
  return noContent(event);
});
