/** ADR-0153 §5: the MCP actions switches of a product and whether the agent may change them. The API decides who reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsMcpActions(productId, options));
});
