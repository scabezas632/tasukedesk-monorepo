/** ADR-0191 §4: cancels an erasure that did not start. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansCancel(id, options));
  return noContent(event);
});
