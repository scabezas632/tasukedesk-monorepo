import { TasukeApiError } from '@tasuke/sdk';

const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/**
 * The level-1 topics of each product of the group (ADR-0116 §6), archived ones flagged, for its aliases: what a new alias can point to and the names of the ones it has. The API
 * reads a product's topics to its members only (ADR-0038), so a product the agent has no role in comes with `topics: null` instead of failing the whole answer.
 */
export default defineEventHandler((event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const group = await client.productGroupsGet(groupId, options);
    const items = await Promise.all(
      group.memberIds.map(async (productId) => {
        try {
          const topics = await collectPages((cursor) => client.topicsList(productId, page(cursor), options));
          return { productId, topics: topics.filter((topic) => topic.depth === 1).map(({ id, name, archived }) => ({ id, name, archived })) };
        } catch (error) {
          if (error instanceof TasukeApiError && error.status === 403) return { productId, topics: null };
          throw error;
        }
      }),
    );
    return { items };
  });
});
