/** ADR-0173 §9: makes a person Publicador, a role of the organization. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsGrantBulletinPublisher(id, options));
  return noContent(event);
});
