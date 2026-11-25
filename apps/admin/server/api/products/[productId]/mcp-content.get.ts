/** ADR-0104 §7: the MCP content switches of a product and whether the agent may change them. The API decides who reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsMcpContent(productId, options));
});
