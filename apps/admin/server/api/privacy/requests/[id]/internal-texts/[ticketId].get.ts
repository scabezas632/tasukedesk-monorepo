/** ADR-0191 §3: what the team wrote among themselves about one ticket of the person, for the officer alone: the file never carries it. */
export default defineEventHandler((event) => {
  const { id, ticketId } = parseShape(privacyTicketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.disclosuresInternalTexts(id, ticketId, options));
});
