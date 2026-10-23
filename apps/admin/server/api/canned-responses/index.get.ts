/** The quick replies a composer's picker offers (`GET /v1/canned-responses`, ADR-0078 §6): for one ticket or escalation and composer, in the API's order (the ticket's topic first). */
export default defineEventHandler(async (event) => {
  const { composer, ticketId, escalationId, q, scope, teamId } = parseShape(cannedResponseOfferedQuery, getQuery(event));
  return callApi(event, (client, options) =>
    client.cannedResponsesOffered(
      {
        composer,
        ...(ticketId === undefined ? {} : { ticketId }),
        ...(escalationId === undefined ? {} : { escalationId }),
        ...(q === undefined ? {} : { q }),
        ...(scope === undefined ? {} : { scope }),
        ...(teamId === undefined ? {} : { teamId }),
      },
      options,
    ),
  );
});
