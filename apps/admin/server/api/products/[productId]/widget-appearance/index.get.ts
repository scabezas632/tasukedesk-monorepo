/**
 * The widget appearance of a product (`GET /v1/products/{productId}/widget-appearance`, ADR-0107 §17, §22): its own options, the organization's and the resolved
 * result, for the «Widget» page. Who may read it is the API's to decide.
 */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsWidgetAppearance(productId, options));
});
