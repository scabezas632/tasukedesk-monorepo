/** ADR-0103 §7, «IAs conectadas»: the agent's own OAuth grants of MCP clients, `GET /v1/me/mcp-grants`. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.ownMcpGrantsList(options)));
