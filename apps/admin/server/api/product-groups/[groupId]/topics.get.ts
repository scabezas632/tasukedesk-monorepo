/**
 * The level-1 topics of each product of the group (ADR-0116 §6), archived ones flagged, for its aliases: what a new alias can point to and the names of the ones it has.
 * One read of the group (`GET /v1/product-groups/{groupId}/topics`), which the API answers to the organization's administrator whether or not they have a role in the
 * products; a refusal is forwarded as the API says it.
 */
export default defineEventHandler((event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productGroupsTopics(groupId, options));
});
