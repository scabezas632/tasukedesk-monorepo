const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/**
 * ADR-0079 §3: what a product offers to the mapping, the teams for the Zendesk groups and the statuses (archived ones left out) for the custom statuses, by id and name only.
 * The API reads them to the members of the product (ADR-0038); its refusal is forwarded, and the editor then leaves those sections to the defaults.
 */
export default defineEventHandler((event) => {
  noStore(event);
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const [teams, catalog] = await Promise.all([collectPages((cursor) => client.teamsList(productId, page(cursor), options)), client.statusesRead(productId, options)]);
    return {
      teams: teams.map(({ id, name }) => ({ id, name })),
      statuses: catalog.statuses.filter((status) => !status.archived).map(({ id, name, category }) => ({ id, name, category })),
    };
  });
});
