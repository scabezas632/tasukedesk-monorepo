/**
 * A text search of tickets (ADR-0082 §5). It reads and writes nothing, yet it is a POST: the text may hold personal data and stays in the body, out of every address, log and history
 * (docs/04). Nothing here logs it, and a refusal never repeats it (`validationProblem`). Which tickets match, and with which engine, is the API's to decide.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(ticketSearchBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsSearch(body, options));
});
