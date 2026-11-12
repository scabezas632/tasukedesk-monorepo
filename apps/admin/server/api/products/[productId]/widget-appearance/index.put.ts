/**
 * The PRODUCT_ADMIN replaces the product's own widget options (`PUT /v1/products/{productId}/widget-appearance`, ADR-0107 §17, §20, §22); an option left out
 * inherits. The API checks the contrast of the resolved pairs: a 422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` comes back with its `violations`, and a
 * `VALIDATION_FAILED` with its `errors[].pointer`, so the page puts each beside its colour. Answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(widgetAppearanceBody, await readBody(event));
  return callApi(event, (client, options) => client.productsConfigureWidgetAppearance(productId, body, options));
});
