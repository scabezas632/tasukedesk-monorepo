/**
 * The counts of the columns of the escalations board (ADR-0129 §6): `GET /v1/escalations/state-counts` with the filters of the queue and the states to count, for the
 * agent of this request. The API decides what the agent may count, with the same scope as the queue; a count carries no escalation data.
 */
export default defineEventHandler((event) => {
  const query = parseShape(escalationStateCountsQuery, getQuery(event));
  return callApi(event, (client, options) => client.escalationsStateCounts(query, options));
});
