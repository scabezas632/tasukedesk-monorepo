/** ADR-0191 §1: writes down how the officer knew that it was the person. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyIdentityBody, await readBody(event));
  await callApi(event, (client, options) => client.personalDataRequestsIdentityCheck(id, body, options));
  return noContent(event);
});
