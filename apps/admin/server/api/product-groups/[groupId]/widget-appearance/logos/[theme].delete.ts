/** Takes the logo of one theme off the group's widget (`DELETE /v1/product-groups/{groupId}/widget-appearance/logos/{theme}`, ADR-0116 §5); answers the new view. */
export default defineEventHandler((event) => {
  const { groupId, theme } = parseShape(productGroupParams.extend(organizationWidgetLogoParams.shape), getRouterParams(event));
  return callApi(event, (client, options) => client.productGroupWidgetLogosRemove(groupId, theme, options));
});
