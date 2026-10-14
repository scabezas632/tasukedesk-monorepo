/** «Derivar» (ADR-0055 §1): the help desk escalates the ticket to a team, with a reason and a summary. Which teams can take it and who may escalate is the API's. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(escalateBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketEscalationsEscalate(id, body, options));
});
