/**
 * Adds and removes the people a reply goes in copy to (ADR-0141 §4, `PATCH /v1/tickets/{id}/participants`). The API decides who may (the owner help desk) and which addresses; the answer is the
 * same view as the read, personal data: `no-store` like every `/api/**` answer, and nothing here logs it.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(participantsBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsChangeParticipants(id, body, options));
});
