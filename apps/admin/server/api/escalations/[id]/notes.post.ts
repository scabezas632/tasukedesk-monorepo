/** A note on an escalation, by the team it is at while it is open (ADR-0055 §6). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationNoteBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsNote(id, body, options));
});
