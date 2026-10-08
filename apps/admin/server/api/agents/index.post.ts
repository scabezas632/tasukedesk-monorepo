export default defineEventHandler(async (event) => {
  const body = parseShape(registerAgentBody, await readBody(event));
  return callApi(event, (client, options) => client.agentsRegister(body, options));
});
