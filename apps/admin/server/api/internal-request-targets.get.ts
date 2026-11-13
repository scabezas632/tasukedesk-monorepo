/** ADR-0110 §2: the products of the organization that receive internal requests, with their active topics, for any active agent to choose from. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.internalRequestTargetsList(options)));
