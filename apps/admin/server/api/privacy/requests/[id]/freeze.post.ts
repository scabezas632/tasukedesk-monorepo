/** ADR-0191 §5: freezes the data of who was marked. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  await callApi(event, (client, options) => client.freezesFreeze(id, options));
  return noContent(event);
});
