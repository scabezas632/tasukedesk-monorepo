/** Where the nodes of the workflow canvas sit (ADR-0093): a presentation datum of the product, read by every member of it (ADR-0038). Statuses nobody placed are not listed. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.workflowCanvasRead(productId, options));
});
