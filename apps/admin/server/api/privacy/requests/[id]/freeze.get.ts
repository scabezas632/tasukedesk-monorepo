/** ADR-0191 §5: what freezing the data of the person would reach now. It changes nothing. */
export default defineEventHandler((event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  return callApi(event, (client, options) => client.freezesPreview(id, options));
});
