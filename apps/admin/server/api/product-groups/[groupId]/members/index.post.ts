/** ADR-0116 §4: adds a product of the organization to the group (a product may be in several). The limit and who may are the API's. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(productGroupMemberBody, await readBody(event));
  await callApi(event, (client, options) => client.productGroupsAddMemberTo(groupId, body, options));
  return noContent(event);
});
