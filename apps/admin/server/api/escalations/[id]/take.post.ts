/** Taking an escalation: any member of the team it is at (ADR-0055 §1). */
export default defineEventHandler((event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  return callApi(event, (client, options) => client.escalationsTake(id, options));
});
