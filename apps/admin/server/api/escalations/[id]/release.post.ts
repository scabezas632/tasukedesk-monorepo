/** Releasing an escalation back to the queue of its team, untaken (ADR-0071 §9): the same people who assign it. */
export default defineEventHandler((event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  return callApi(event, (client, options) => client.escalationsRelease(id, options));
});
