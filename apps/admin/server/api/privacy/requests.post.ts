/** ADR-0191 §1: writes down a request somebody made. The name and the address are personal data: they come in the body, and a refusal never repeats them. */
export default defineEventHandler(async (event) => {
  const body = parseShape(privacyOpenBody, await readBody(event));
  const opened = await callApi(event, (client, options) => client.personalDataRequestsOpen(body, options));
  setResponseStatus(event, 201);
  return opened;
});
