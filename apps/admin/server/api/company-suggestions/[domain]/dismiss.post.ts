/** Dismisses the suggestion of a domain (ADR-0092 §3): it is not suggested again until restored. 204; 404 `COMPANY_SUGGESTION_NOT_FOUND` is the API's to say. */
export default defineEventHandler(async (event) => {
  const { domain } = parseShape(companySuggestionParams, getRouterParams(event));
  await callApi(event, (client, options) => client.companySuggestionsDismiss(domain, options));
  return noContent(event);
});
