const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/**
 * Every product, for the platform admin who picks one to give a role in or to make an API key for. Only what the picker needs: the way customers are verified is the product administrators'
 * and never travels here. The API refuses anyone else.
 */
export default defineEventHandler((event) =>
  callApi(event, async (client, options) => {
    const products = await collectPages((cursor) => client.productsList(page(cursor), options));
    return { items: products.map(({ id, name, prefix, active }) => ({ id, name, prefix, active })) };
  }),
);
