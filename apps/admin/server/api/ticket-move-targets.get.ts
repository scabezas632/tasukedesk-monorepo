/**
 * ADR-0095 section 2: the products of the organization a ticket may be moved to, with their active topics, for any active agent to choose from. With the `groupId` of a
 * ticket that entered through a product group, only the products of that group (ADR-0116 §13).
 */
export default defineEventHandler((event) => {
  const query = parseShape(ticketMoveTargetsQuery, getQuery(event));
  return callApi(event, (client, options) => client.ticketMoveTargetsList(query, options));
});
