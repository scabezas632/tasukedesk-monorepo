/** ADR-0191 §3: what the file of the person would tell, and where there is something that it leaves out. It changes nothing. */
export default defineEventHandler((event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  return callApi(event, (client, options) => client.disclosuresPreview(id, options));
});
