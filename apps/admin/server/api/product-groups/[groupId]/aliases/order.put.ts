/** ADR-0116 §6: the whole order of the group's aliases, the one the widget shows them in. The API checks it names every alias once. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(productGroupAliasOrderBody, await readBody(event));
  await callApi(event, (client, options) => client.productGroupsReorderAliasesOf(groupId, body, options));
  return noContent(event);
});
