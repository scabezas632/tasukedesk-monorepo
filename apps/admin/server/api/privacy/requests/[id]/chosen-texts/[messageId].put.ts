/** ADR-0191 §4: a text of somebody else that names the person loses its content too. */
export default defineEventHandler(async (event) => {
  const { id, messageId } = parseShape(privacyTextParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansChooseText(id, messageId, options));
  return noContent(event);
});
