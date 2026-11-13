/** ADR-0110 §1, «Recibe solicitudes internas»: whether the product receives internal requests from other products. The API decides who reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsInternalRequests(productId, options));
});
