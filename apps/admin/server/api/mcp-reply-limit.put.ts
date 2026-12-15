/** ADR-0153 §7: the organization administrator sets the replies per agent per hour (1 to 100). The API checks the range again, decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const body = parseShape(mcpReplyLimitBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpReplyLimitConfigure(body, options));
});
