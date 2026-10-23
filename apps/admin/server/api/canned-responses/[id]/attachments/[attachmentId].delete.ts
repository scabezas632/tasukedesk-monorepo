/** Removes one of a quick reply's own files (`DELETE /v1/canned-responses/{id}/attachments/{attachmentId}`, ADR-0080 §7); copies already sent in tickets stay. */
export default defineEventHandler(async (event) => {
  const { id, attachmentId } = parseShape(cannedResponseFileParams, getRouterParams(event));
  await callApi(event, (client, options) => client.cannedResponsesRemoveAttachment(id, attachmentId, options));
  return noContent(event);
});
