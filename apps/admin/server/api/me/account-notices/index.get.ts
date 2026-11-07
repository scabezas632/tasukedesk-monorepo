/** ADR-0102 §3.6: a page of the agent's notices that name no ticket (AGENT_RENAMED), which the bell merges with the ticket notices. */
export default defineEventHandler((event) => {
  const query = parseShape(accountNoticeListQuery, getQuery(event));
  return callApi(event, (client, options) => client.myAccountNoticesList(query, options));
});
