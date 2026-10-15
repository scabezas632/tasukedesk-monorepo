/**
 * A search of the contacts directory (ADR-0057). It reads and writes nothing, yet it is a POST: the text is personal data (a name, an address) and stays in the body, out of every address,
 * log and history (docs/04). Nothing here logs it, and a refusal never repeats it (`validationProblem`).
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(contactSearchBody, await readBody(event));
  return callApi(event, (client, options) => client.contactDirectorySearch(body, options));
});
