/** The headers of a download the browser receives as the API wrote them (ADR-0049 §4): the file can neither run nor be cached. */
const PASSED_HEADERS = ['content-type', 'content-length', 'content-disposition', 'x-content-type-options', 'content-security-policy', 'cache-control'] as const;

/**
 * A file of a message (`GET /v1/tickets/{id}/attachments/{attachmentId}`, ADR-0049 §4), streamed through with the agent's session: the browser never sees the API,
 * its token or the store. `?disposition=inline` asks for the preview of a raster image; the API decides whether it is one.
 */
export default defineEventHandler(async (event) => {
  const { id, attachmentId } = parseShape(attachmentParams, getRouterParams(event));
  const { disposition } = parseShape(attachmentQuery, getQuery(event));
  const response = await callApi(event, (client, options) => client.attachmentsOpen(id, attachmentId, disposition === undefined ? {} : { disposition }, options));
  for (const name of PASSED_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) setResponseHeader(event, name, value);
  }
  if (response.body === null) return null;
  return sendStream(event, response.body);
});
