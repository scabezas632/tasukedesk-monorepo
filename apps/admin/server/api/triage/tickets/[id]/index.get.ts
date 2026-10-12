/** A ticket of the triage queue with its messages, for the triage team. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.triageGet(id, options));
});
