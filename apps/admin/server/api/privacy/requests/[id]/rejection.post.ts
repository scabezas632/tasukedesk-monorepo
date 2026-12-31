/** ADR-0191 §1: closes a request as rejected, with a reason. Nothing is sent to the person. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyRejectionBody, await readBody(event));
  await callApi(event, (client, options) => client.personalDataRequestsReject(id, body, options));
  return noContent(event);
});
