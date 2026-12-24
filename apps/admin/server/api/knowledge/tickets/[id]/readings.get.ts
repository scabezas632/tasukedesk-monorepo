/** ADR-0170 §4: what the customer read in the day before the ticket; whoever may read the ticket. Empty for any other one. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articleReadingsOfTicket(id, options));
});
