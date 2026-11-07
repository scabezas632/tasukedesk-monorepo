/** ADR-0103 §6: the AI assistants (MCP clients) the organization enables and where each known one stands. Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mcpClientsRead(options)));
