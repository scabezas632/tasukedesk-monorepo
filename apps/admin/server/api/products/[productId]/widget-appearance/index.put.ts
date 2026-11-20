/**
 * The PRODUCT_ADMIN replaces the product's own widget options (`PUT /v1/products/{productId}/widget-appearance`, ADR-0107 §17, §20, §22); an option left out
 * inherits. The API never refuses a colour for contrast (ADR-0119): the new view carries the pairs below it as `contrastWarnings`, which the page puts beside
 * each colour. A `VALIDATION_FAILED` comes back with its `errors[].pointer`. Answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(widgetAppearanceBody, await readBody(event));
  return callApi(event, (client, options) => client.productsConfigureWidgetAppearance(productId, body, options));
});
