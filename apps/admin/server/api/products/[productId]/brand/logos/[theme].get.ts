/** The logo of one theme of the brand of a product (`GET /v1/products/{productId}/brand/logos/{theme}`, ADR-0163 §4), for the preview of the «Marca» page. */
export default defineEventHandler(async (event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  return sendImage(event, await callApi(event, (client, options) => client.productBrandReadLogo(productId, theme, options)));
});
