/** ADR-0191 §5: the person accepts that one of their open tickets goes on. */
export default defineEventHandler(async (event) => {
  const { id, ticketId } = parseShape(privacyTicketParams, getRouterParams(event));
  await callApi(event, (client, options) => client.freezesAccept(id, ticketId, options));
  return noContent(event);
});
