/** Takes the logo of one theme off the product's widget (`DELETE /v1/products/{productId}/widget-appearance/logos/{theme}`, ADR-0107 §21); answers the new view. */
export default defineEventHandler((event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productWidgetLogosRemove(productId, theme, options));
});
