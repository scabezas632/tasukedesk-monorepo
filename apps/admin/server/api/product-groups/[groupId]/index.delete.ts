/** ADR-0116 §10: deletes a product group with its aliases; the tickets that came in through it keep it. The API decides. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productGroupsDelete(groupId, options));
  return noContent(event);
});
