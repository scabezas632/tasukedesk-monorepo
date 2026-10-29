/**
 * One page of the suggestions of companies (`GET /v1/company-suggestions`, ADR-0092 §3, §6: the organization's administrator only): a domain and how many contacts of it have no
 * company, the dismissed ones too (flagged) with `includeDismissed=true`. A page may be short while a next one exists: the panel follows `nextCursor`, never the size of the page.
 */
export default defineEventHandler((event) => {
  const { includeDismissed, ...page } = parseShape(companySuggestionsQuery, getQuery(event));
  return callApi(event, (client, options) => client.companySuggestionsList({ ...page, ...(includeDismissed === undefined ? {} : { includeDismissed }) }, options));
});
