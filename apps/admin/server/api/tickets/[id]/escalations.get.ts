/** How many escalations of the ticket are read in full at once. */
const DETAIL_READS = 6;

/**
 * The escalations of a ticket (ADR-0055), each in full: the API lists the ones the agent may read, and the panel shows their legs, questions and notes. The list is not paged
 * (`TicketEscalationList` has no cursor: a ticket has few escalations), and the details are read a few at a time. One round trip for the browser; a failed read fails the whole
 * answer, so the panel never shows half of them as if they were all.
 */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const { items } = await client.ticketEscalationsList(id, options);
    return { items: await mapBounded(items, DETAIL_READS, (summary) => client.escalationsGet(summary.id, options)) };
  });
});
