/** Takes the logo of one theme off the public pages of a product (`DELETE /v1/products/{productId}/public-pages/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler((event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productPublicPagesRemoveLogo(productId, theme, options));
});
