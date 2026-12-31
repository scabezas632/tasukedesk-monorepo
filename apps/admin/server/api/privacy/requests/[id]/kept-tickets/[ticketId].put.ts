/** ADR-0191 §4: leaves one ticket out of the erasure, with a reason. */
export default defineEventHandler(async (event) => {
  const { id, ticketId } = parseShape(privacyTicketParams, getRouterParams(event));
  const body = parseShape(privacyKeepBody, await readBody(event));
  await callApi(event, (client, options) => client.erasurePlansKeep(id, ticketId, body, options));
  return noContent(event);
});
