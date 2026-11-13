/**
 * «Mensaje a <producto>» (ADR-0110 §5): the interlocutor writes in the dependent ticket, as its requester. It never reaches the customer of this ticket (golden rule 1); only the
 * current interlocutor may (`INTERNAL_REQUEST_REPLY_NOT_ALLOWED` for anyone else), which the API decides.
 */
export default defineEventHandler(async (event) => {
  const { id, dependentId } = parseShape(dependencyParams, getRouterParams(event));
  const body = parseShape(internalRequestReplyBody, await readBody(event));
  return callApi(event, (client, options) => client.internalRequestsReply(id, dependentId, body, options));
});
