/** ADR-0153 §5: the organization administrator sets whether a PRODUCT_ADMIN may turn replying from AI assistants on in their products. The API decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const body = parseShape(mcpActionsDelegationBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpActionsDelegationConfigure(body, options));
});
