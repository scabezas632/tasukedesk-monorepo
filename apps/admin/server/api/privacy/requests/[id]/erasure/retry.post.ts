/** ADR-0191 §4: tries again an erasure that stopped. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansRetry(id, options));
  return noContent(event);
});
