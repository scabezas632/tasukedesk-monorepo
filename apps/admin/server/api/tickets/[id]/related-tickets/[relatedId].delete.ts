/** «Quitar relación» (ADR-0076 §1): the same people who relate; the escalations the tickets were linked to do not change. The API decides. */
export default defineEventHandler((event) => {
  const { id, relatedId } = parseShape(relatedTicketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.relatedTicketsUnrelate(id, relatedId, options));
});
