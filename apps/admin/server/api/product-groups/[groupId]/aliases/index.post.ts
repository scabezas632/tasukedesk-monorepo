/** ADR-0116 §6: adds an alias to the group, pointing to a product of it and one of its level-1 topics; answers its id. Whether they may, and the label, are the API's to say. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(productGroupAliasBody, await readBody(event));
  return callApi(event, (client, options) => client.productGroupsAddAliasTo(groupId, body, options));
});
