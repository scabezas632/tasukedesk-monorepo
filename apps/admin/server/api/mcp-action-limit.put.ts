/** ADR-0156 §10: the organization administrator sets the modifications per agent per hour (1 to 500). The API checks the range again, decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const body = parseShape(mcpActionLimitBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpActionLimitConfigure(body, options));
});
