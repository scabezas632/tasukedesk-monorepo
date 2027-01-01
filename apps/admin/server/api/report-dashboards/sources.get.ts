const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });
const AT_ONCE = 5;

/**
 * What a card over several products may be grouped and filtered by (ADR-0192 §8), of the ones the agent may put in a dashboard, where they are a supervisor or above: the teams, the companies, the
 * aliases of the widget with their groups and the fields of the organization that those products use, which a supervisor reads in the catalog of each (ADR-0120 §6). Any failed read fails the whole answer, so nothing is said to be gone when it is not.
 */
export default defineEventHandler((event) =>
  callApi(event, async (client, options) => {
    const me = await client.meGet(options);
    if (me.kind !== 'AGENT') throw createError({ statusCode: 403, data: { code: 'AUTHENTICATION_FAILED' } });
    const productIds = me.memberships.filter(({ role }) => role === 'SUPERVISOR' || role === 'PRODUCT_ADMIN').map(({ productId }) => productId);
    const [companies, products] = await Promise.all([
      collectPages((cursor) => client.companiesList(page(cursor), options)),
      mapBounded(productIds, AT_ONCE, async (productId) => {
        const [teams, catalog, aliases] = await Promise.all([
          collectPages((cursor) => client.teamsList(productId, page(cursor), options)),
          client.customFieldsRead(productId, options),
          client.productAliasesList(productId, options),
        ]);
        return { teams, aliases: aliases.items.map((alias) => ({ ...alias, productId })), fields: catalog.fields.filter(({ scope }) => scope === 'ORGANIZATION') };
      }),
    ]);
    // A field that one product stopped using is still in use in another: the one in use says so.
    const fields = new Map(products.flatMap((product) => product.fields).sort((a, b) => Number(b.archived) - Number(a.archived)).map((field) => [field.id, field]));
    return { companies, teams: products.flatMap(({ teams }) => teams), fields: [...fields.values()], aliases: products.flatMap(({ aliases }) => aliases) };
  }),
);
