/** Sends a failed reply again, at once (`POST /v1/tickets/{id}/replies/{messageId}/resend`, ADR-0048 §9). */
export default defineEventHandler((event) => {
  const { id, messageId } = parseShape(replyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.repliesResend(id, messageId, options));
});
