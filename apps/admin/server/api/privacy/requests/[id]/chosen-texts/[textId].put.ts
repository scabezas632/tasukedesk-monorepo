/** ADR-0191 §4: a text of somebody else that names the person loses its content too. */
export default defineEventHandler(async (event) => {
  const { id, textId } = parseShape(privacyTextParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansChooseText(id, textId, options));
  return noContent(event);
});
