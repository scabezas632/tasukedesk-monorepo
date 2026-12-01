/** The headers of a download the browser receives as the API wrote them (ADR-0049 §4): the file can neither run nor be cached. */
const PASSED_HEADERS = ['content-type', 'content-length', 'content-disposition', 'x-content-type-options', 'content-security-policy', 'cache-control'] as const;

/**
 * A file of the conversation of an internal request (`GET /v1/tickets/{id}/dependencies/{dependentTicketId}/attachments/{attachmentId}`, ADR-0110 §5), streamed through
 * with the agent's session, like a file of the ticket's own messages: the browser never sees the API, its token or the store. Who may read it is the API's to decide.
 * `?disposition=inline` asks for the preview of a raster image.
 */
export default defineEventHandler(async (event) => {
  const { id, dependentId, attachmentId } = parseShape(dependencyAttachmentParams, getRouterParams(event));
  const { disposition } = parseShape(attachmentQuery, getQuery(event));
  const response = await callApi(event, (client, options) => client.internalRequestAttachmentsOpen(id, dependentId, attachmentId, disposition === undefined ? {} : { disposition }, options));
  for (const name of PASSED_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) setResponseHeader(event, name, value);
  }
  if (response.body === null) return null;
  return sendStream(event, response.body);
});
