/** One product group: its products, its aliases and its customer identity (the host of the keys and their ids, never their address or material). */
export default defineEventHandler((event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productGroupsGet(groupId, options));
});
