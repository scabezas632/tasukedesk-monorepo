/** The one «Deshacer» of a common reply (ADR-0076 §5): its author cancels every reply that has not left; the API answers where each one ended. */
export default defineEventHandler((event) => {
  const { id } = parseShape(commonReplyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.commonRepliesCancel(id, options));
});
