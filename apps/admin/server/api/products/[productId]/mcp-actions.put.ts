/** ADR-0153 §5: sets the MCP actions switches of a product (a TENANT_ADMIN, or its PRODUCT_ADMIN while delegated). The API decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(productMcpActionsBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureMcpActions(productId, body, options));
  return noContent(event);
});
