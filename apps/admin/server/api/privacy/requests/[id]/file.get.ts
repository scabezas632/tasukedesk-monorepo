/** The headers of the file, which the browser receives as the API wrote them: it is only downloaded, and nobody keeps it on the way. */
const PASSED_HEADERS = ['content-type', 'content-length', 'content-disposition', 'x-content-type-options', 'cache-control'] as const;

/** ADR-0191 §3: the file with the data of the person, streamed through with the session of the officer. Each download is written down by the API. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const response = await callApi(event, (client, options) => client.personalDataFileOpen(id, options));
  for (const name of PASSED_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) setResponseHeader(event, name, value);
  }
  if (response.body === null) return null;
  return sendStream(event, response.body);
});
