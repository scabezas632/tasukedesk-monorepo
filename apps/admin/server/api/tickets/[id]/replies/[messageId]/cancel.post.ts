/** The undo of a reply by its author while it is scheduled (`POST /v1/tickets/{id}/replies/{messageId}/cancel`): answers its text to edit and its files, pending again (ADR-0087), as the API gives them. */
export default defineEventHandler((event) => {
  const { id, messageId } = parseShape(replyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.repliesCancel(id, messageId, options));
});
