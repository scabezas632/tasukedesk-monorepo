/** ADR-0191 §4: takes in again a ticket that was left out. */
export default defineEventHandler(async (event) => {
  const { id, ticketId } = parseShape(privacyTicketParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansStopKeeping(id, ticketId, options));
  return noContent(event);
});
