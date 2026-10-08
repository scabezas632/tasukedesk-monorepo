/**
 * Publishes the next version of the workflow: the complete graph the administrator edited and the version it started from. A 409 CONCURRENT_MODIFICATION (someone published first) and every
 * refusal of the rules of a workflow go back as the API said them: the panel shows the conflict and the reason, it never decides them.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(publishWorkflowBody, await readBody(event));
  return callApi(event, (client, options) => client.workflowsPublish(productId, body, options));
});
