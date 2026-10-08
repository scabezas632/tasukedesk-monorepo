/**
 * The product and, for who administers it, how it verifies its customers (issuer, the HOST of the keys and the algorithms). The answer is built field by field: the address of the keys is never
 * shown (its query can carry a secret), so nothing that is not named here can reach the browser even if the API one day sent it.
 */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const product = await client.productsGet(productId, options);
    const identity = product.customerIdentity;
    return {
      id: product.id,
      name: product.name,
      prefix: product.prefix,
      active: product.active,
      customerIdentity: identity === null ? null : { issuer: identity.issuer, jwksHost: identity.jwksHost, algorithms: identity.algorithms },
    };
  });
});
