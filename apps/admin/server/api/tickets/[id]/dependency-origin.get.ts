/** ADR-0110 §4: where a dependent (INTERNAL) ticket came from, with its interlocutor; the origin ticket itself only for who also reads it. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.internalRequestsDependencyOrigin(id, options));
});
