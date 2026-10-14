/**
 * The escalations of a ticket (ADR-0055), each in full: the API lists the ones the agent may read, and the panel shows their legs, questions and notes. One round trip for the
 * browser; a failed read fails the whole answer, so the panel never shows half of them as if they were all.
 */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, async (client, options) => {
    const { items } = await client.ticketEscalationsList(id, options);
    return { items: await Promise.all(items.map((summary) => client.escalationsGet(summary.id, options))) };
  });
});
