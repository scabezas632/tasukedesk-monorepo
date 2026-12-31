/** ADR-0191 §1: which contacts, and which addresses only in copy, are the person. It replaces what was marked. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyPersonBody, await readBody(event));
  await callApi(event, (client, options) => client.erasurePlansMark(id, body, options));
  return noContent(event);
});
