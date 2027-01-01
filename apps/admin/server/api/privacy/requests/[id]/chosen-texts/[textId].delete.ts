/** ADR-0191 §4: leaves that text as it is. */
export default defineEventHandler(async (event) => {
  const { id, textId } = parseShape(privacyTextParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansLeave(id, textId, options));
  return noContent(event);
});
