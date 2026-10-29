/** Restores a dismissed suggestion (ADR-0092 §3): the domain is suggested again while it still has contacts without company. 204; 404 `COMPANY_SUGGESTION_NOT_FOUND`. */
export default defineEventHandler(async (event) => {
  const { domain } = parseShape(companySuggestionParams, getRouterParams(event));
  await callApi(event, (client, options) => client.companySuggestionsRestore(domain, options));
  return noContent(event);
});
