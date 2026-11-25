/** ADR-0104 §7: the organization administrator sets whether a PRODUCT_ADMIN may turn the MCP content of their products on and off. The API decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const body = parseShape(mcpContentDelegationBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpContentDelegationConfigure(body, options));
});
