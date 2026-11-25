/** ADR-0104 §7: sets the four MCP content switches of a product (a TENANT_ADMIN, or its PRODUCT_ADMIN while delegated). The API decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(productMcpContentBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureMcpContent(productId, body, options));
  return noContent(event);
});
