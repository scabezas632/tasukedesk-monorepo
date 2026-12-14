/** The automation rules turned on that would stop changing the status with this draft (`POST /v1/products/{productId}/workflow-versions/automation-check`, ADR-0144 §5). It publishes nothing. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(checkWorkflowAutomationsBody, await readBody(event));
  return callApi(event, (client, options) => client.workflowsCheckAutomations(productId, body, options));
});
