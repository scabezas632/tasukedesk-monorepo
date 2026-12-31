/** ADR-0191 §2: names who attends the personal data requests of the organization; the API decides who may. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsGrantPrivacyOfficer(id, options));
  return noContent(event);
});
