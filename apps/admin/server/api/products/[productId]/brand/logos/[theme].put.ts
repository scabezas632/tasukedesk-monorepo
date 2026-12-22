/** Uploads the logo of one theme of the brand of a product (`PUT /v1/products/{productId}/brand/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler(async (event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  const file = await readLogoUpload(event);
  return callApi(event, (client, options) => client.productBrandUploadLogo(productId, theme, { file }, options));
});
