/** ADR-0116 §10: removes a product from the group, and with it its aliases in the group. The API decides. */
export default defineEventHandler(async (event) => {
  const { groupId, productId } = parseShape(productGroupMemberParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productGroupsRemoveMemberFrom(groupId, productId, options));
  return noContent(event);
});
