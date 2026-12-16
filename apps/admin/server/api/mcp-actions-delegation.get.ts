/** ADR-0153 §5: whether a PRODUCT_ADMIN may turn replying from AI assistants on in their own products. Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mcpActionsDelegationRead(options)));
