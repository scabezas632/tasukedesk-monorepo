/** ADR-0191 §1: extends the deadline, once and with a reason. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyExtensionBody, await readBody(event));
  await callApi(event, (client, options) => client.personalDataRequestsExtend(id, body, options));
  return noContent(event);
});
