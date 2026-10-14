/** A question of the specialists to the help desk (ADR-0055 §4); it never reaches the customer. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationQuestionBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsRequest(id, body, options));
});
