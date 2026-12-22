/**
 * The logo of one theme of the group's widget (`PUT /v1/product-groups/{groupId}/widget-appearance/logos/{theme}`, ADR-0116 §5 with ADR-0107 §21): one file, passed on
 * to the API with the agent's session. The BFF refuses a body that does not say its length (411) and one over the limit (413) before reading it; the API reads the bytes
 * again, judges their type by content, size and dimensions, re-encodes them and answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { groupId, theme } = parseShape(productGroupParams.extend(organizationWidgetLogoParams.shape), getRouterParams(event));
  const file = await readLogoUpload(event);
  return callApi(event, (client, options) => client.productGroupWidgetLogosUpload(groupId, theme, { file }, options));
});
