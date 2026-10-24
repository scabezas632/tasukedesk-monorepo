/** ADR-0082 §2: chooses the engine the organization searches tickets with. Both install modes; who may choose (the organization's administrator) and whether Atlas Search exists is the API's. */
export default defineEventHandler(async (event) => {
  const body = parseShape(ticketSearchEngineBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketSearchEngineChoose(body, options));
});
