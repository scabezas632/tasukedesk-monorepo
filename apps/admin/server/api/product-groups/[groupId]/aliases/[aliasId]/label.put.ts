/** ADR-0116 §6: renames an alias of the group; the tickets already created keep the label they stored. Whether it is free in the group is the API's to say. */
export default defineEventHandler(async (event) => {
  const { groupId, aliasId } = parseShape(productGroupAliasParams, getRouterParams(event));
  const body = parseShape(productGroupAliasLabelBody, await readBody(event));
  await callApi(event, (client, options) => client.productGroupsRenameAliasOf(groupId, aliasId, body, options));
  return noContent(event);
});
