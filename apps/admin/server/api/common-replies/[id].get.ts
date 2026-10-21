/** The progress of a common reply (ADR-0076 §5): the shared instant every reply leaves at and where the reply of each ticket is. Its author's help desk reads it. */
export default defineEventHandler((event) => {
  const { id } = parseShape(commonReplyParams, getRouterParams(event));
  return callApi(event, (client, options) => client.commonRepliesGet(id, options));
});
