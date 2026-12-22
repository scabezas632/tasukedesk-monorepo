/**
 * The logo of one theme of the product's widget (`PUT /v1/products/{productId}/widget-appearance/logos/{theme}`, ADR-0107 §21): one file, passed on to the API with
 * the agent's session. The BFF refuses a body that does not say its length (411: it could not be bounded before it is buffered) and one over the limit (413)
 * before reading it; the API reads the bytes again, judges their type by content, size and dimensions, re-encodes them and answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  const file = await readLogoUpload(event);
  return callApi(event, (client, options) => client.productWidgetLogosUpload(productId, theme, { file }, options));
});
