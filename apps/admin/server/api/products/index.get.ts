/**
 * The products the agent works in: the ones where they have a role (`GET /v1/me`), each read through the member read of ADR-0038. The product list route is not used because it only
 * shows what the agent administers; a platform admin without a role has no ticket access (docs/03), so there is nothing to switch to.
 */
export default defineEventHandler((event) =>
  callApi(event, async (client, options) => {
    const me = await client.meGet(options);
    if (me.kind !== 'AGENT') throw createError({ statusCode: 403, data: { code: 'AUTHENTICATION_FAILED' } });
    const ids = [...new Set(me.memberships.map((membership) => membership.productId))];
    const products = await Promise.all(ids.map((id) => client.productsGet(id, options)));
    return { items: products.sort((a, b) => a.name.localeCompare(b.name)) };
  }),
);
