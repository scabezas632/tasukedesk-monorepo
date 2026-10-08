const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/**
 * What the panel needs to turn ids into names for one product (ADR-0038): statuses (archived ones marked), topics, teams, the agents with a role in the product (a reduced view) and the
 * companies. One round trip for the browser; any failed read fails the whole answer, so no name is ever shown for the wrong id.
 */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const [catalog, topics, teams, agents, companies] = await Promise.all([
      client.statusesRead(productId, options),
      collectPages((cursor) => client.topicsList(productId, page(cursor), options)),
      collectPages((cursor) => client.teamsList(productId, page(cursor), options)),
      collectPages((cursor) => client.productAgentsList(productId, page(cursor), options)),
      collectPages((cursor) => client.companiesList(page(cursor), options)),
    ]);
    return { defaultNewStatusId: catalog.defaultNewStatusId, statuses: catalog.statuses, topics, teams, agents, companies };
  });
});
