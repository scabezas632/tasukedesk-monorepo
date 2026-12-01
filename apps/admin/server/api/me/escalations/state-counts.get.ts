/**
 * The counts of the columns of «Mis derivaciones» (ADR-0129 §6): `GET /v1/me/escalations/state-counts` with the filters of the list and the states to count, for the
 * agent of this request; the same scope as the list, and no escalation data.
 */
export default defineEventHandler((event) => {
  const query = parseShape(myEscalationStateCountsQuery, getQuery(event));
  return callApi(event, (client, options) => client.myEscalationsStateCounts(query, options));
});
