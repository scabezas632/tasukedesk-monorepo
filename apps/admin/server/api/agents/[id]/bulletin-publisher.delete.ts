/** ADR-0173 §9: removes the role Publicador; the roles of Desk and Dojo stay. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsRevokeBulletinPublisher(id, options));
  return noContent(event);
});
