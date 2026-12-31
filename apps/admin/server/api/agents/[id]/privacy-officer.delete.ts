/** ADR-0191 §2: takes that permission away; the API decides who may. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsRevokePrivacyOfficer(id, options));
  return noContent(event);
});
