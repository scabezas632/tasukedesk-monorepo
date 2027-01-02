/** ADR-0191 §5: corrects the name or the address of one contact of the person, in the body and never in an address. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyCorrectBody, await readBody(event));
  await callApi(event, (client, options) => client.correctionsCorrect(id, body, options));
  return noContent(event);
});
