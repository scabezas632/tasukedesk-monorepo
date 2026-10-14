/** «Responder a la derivación» (ADR-0055 §4): the help desk answers the question of the specialists. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationAnswerBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsProvide(id, body, options));
});
