/** ADR-0191 §1: closes a request as answered. Nothing is sent to the person: the officer told them. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  await callApi(event, (client, options) => client.personalDataRequestsAnswer(id, options));
  return noContent(event);
});
