/** ADR-0095 section 2: the products of the organization a ticket may be moved to, with their active topics, for any active agent to choose from. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.ticketMoveTargetsList(undefined, options)));
