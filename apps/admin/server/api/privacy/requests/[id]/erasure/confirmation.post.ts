/** ADR-0191 §4: confirms the erasure with the number of the request, typed by hand. It starts 24 hours later. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyConfirmBody, await readBody(event));
  await callApi(event, (client, options) => client.erasurePlansConfirm(id, body, options));
  return noContent(event);
});
