/** ADR-0110 §4, §5: the dependencies of a ticket, each with what the agent may see of it, its public conversation and whether the agent is the interlocutor. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.internalRequestsDependencies(id, options));
});
