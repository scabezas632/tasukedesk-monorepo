/** ADR-0156 §10: the modifications per agent per hour the AI assistants may make (60 while the organization never set it). Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mcpActionLimitRead(options)));
