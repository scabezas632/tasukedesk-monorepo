/** A published version of the workflow. A ticket keeps the version it was created with, so the panel reads that one (ADR-0038). */
export default defineEventHandler((event) => {
  const { productId, number } = parseShape(workflowParams, getRouterParams(event));
  return callApi(event, (client, options) => client.workflowsRead(productId, number, options));
});
