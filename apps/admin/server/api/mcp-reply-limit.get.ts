/** ADR-0153 §7: the replies per agent per hour the AI assistants may send (20 while the organization never set it). Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mcpReplyLimitRead(options)));
