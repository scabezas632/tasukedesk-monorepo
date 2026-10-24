/**
 * A bulk action on the tickets the agent selected in the inbox (ADR-0084): the API runs the single change of each ticket, as the agent, and answers each one (changed, unchanged or
 * refused with its code). The BFF only checks the shape.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(ticketBulkActionBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketBulkActionsApply(body, options));
});
