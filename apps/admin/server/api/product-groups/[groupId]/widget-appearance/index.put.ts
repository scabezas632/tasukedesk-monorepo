/**
 * Replaces the group's own widget options (`PUT /v1/product-groups/{groupId}/widget-appearance`, ADR-0116 §5); an option left out inherits from the organization. The API
 * ignores a logo (a group has none of its own) and never refuses a colour for contrast: the new view carries its `contrastWarnings` (ADR-0119). Its refusals come
 * back as they are. Answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(widgetAppearanceBody, await readBody(event));
  return callApi(event, (client, options) => client.productGroupsConfigureWidgetAppearance(groupId, body, options));
});
