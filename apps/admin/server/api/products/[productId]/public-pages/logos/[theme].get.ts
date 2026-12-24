/** The logo of one theme of the public pages of a product (`GET /v1/products/{productId}/public-pages/logos/{theme}`, ADR-0163 §4), for the preview of the «Páginas públicas» page. */
export default defineEventHandler(async (event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  return sendImage(event, await callApi(event, (client, options) => client.productPublicPagesReadLogo(productId, theme, options)));
});
