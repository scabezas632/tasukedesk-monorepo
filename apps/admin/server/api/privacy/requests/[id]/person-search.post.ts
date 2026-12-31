/** ADR-0191 §1: looks for the person. It changes nothing, yet it is a POST: the text is personal data and stays in the body, out of every address, log and history. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacySearchBody, await readBody(event));
  return callApi(event, (client, options) => client.erasurePlansFind(id, body, options));
});
