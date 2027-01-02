/** ADR-0191 §5: the person does not accept it any more, or it was written down by mistake. */
export default defineEventHandler(async (event) => {
  const { id, ticketId } = parseShape(privacyTicketParams, getRouterParams(event));
  await callApi(event, (client, options) => client.freezesDoNotAccept(id, ticketId, options));
  return noContent(event);
});
