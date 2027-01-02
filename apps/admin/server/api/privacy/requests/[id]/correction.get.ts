/** ADR-0191 §5: what there is to correct of who was marked, and where else it has to be corrected. It changes nothing. */
export default defineEventHandler((event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  return callApi(event, (client, options) => client.correctionsPreview(id, options));
});
