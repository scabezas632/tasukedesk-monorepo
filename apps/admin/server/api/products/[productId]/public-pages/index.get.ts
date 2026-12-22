/** The public pages of a product (`GET /v1/products/{productId}/public-pages`, ADR-0163 §4), for the «Páginas públicas» page. Who may read it is the API's to decide. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productPublicPagesShow(productId, options));
});
