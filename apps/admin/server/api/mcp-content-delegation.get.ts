/** ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their own products on and off. Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mcpContentDelegationRead(options)));
