/**
 * The product and, for who administers it, how it verifies its customers (issuer, the key source with the HOST of the keys or the ids of configured keys, the algorithms and the
 * allowed origins of the widget). The answer is built field by field: the address of the keys is never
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
      customerIdentity:
        identity === null
          ? null
          : {
              issuer: identity.issuer,
              keySource: identity.keySource,
              jwksHost: identity.jwksHost,
              publicKeyIds: identity.publicKeyIds, // the ids of configured keys, never their material (ADR-0044)
              algorithms: identity.algorithms,
              allowedOrigins: identity.allowedOrigins,
            },
    };
  });
});
