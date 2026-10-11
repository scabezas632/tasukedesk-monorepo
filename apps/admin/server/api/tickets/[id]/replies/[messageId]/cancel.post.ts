/** The undo of a reply by its author while it is scheduled (`POST /v1/tickets/{id}/replies/{messageId}/cancel`): answers its text to edit. */
export default defineEventHandler((event) => {
  const { id, messageId } = parseShape(replyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.repliesCancel(id, messageId, options));
});
