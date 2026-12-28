/** The portal of the academy of a product (ADR-0176 §1), for who administers it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  return callApi(event, (client, options) => client.academyPortalsOfProduct(productId, options));
});
