/** The widget appearance of a group (`GET /v1/product-groups/{groupId}/widget-appearance`, ADR-0116 §5): its own options, the organization's and the result. */
export default defineEventHandler((event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productGroupsWidgetAppearance(groupId, options));
});
