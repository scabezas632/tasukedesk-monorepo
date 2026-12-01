/**
 * Who a reply to the customer goes in copy to (ADR-0127): the count for every agent who reads the ticket, the addresses only for its owner help desk (the API decides and
 * leaves them out for anyone else). Personal data: every `/api/**` answer is `no-store` (`routeRules`), and nothing here logs it.
 */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.ticketsParticipants(id, options));
});
