/** ADR-0116 §10, §14: removes an alias of the group; the API pauses the automation rules that name it. */
export default defineEventHandler(async (event) => {
  const { groupId, aliasId } = parseShape(productGroupAliasParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productGroupsRemoveAliasOf(groupId, aliasId, options));
  return noContent(event);
});
