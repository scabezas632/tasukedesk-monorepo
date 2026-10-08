/** One page of the agents (`GET /v1/agents`, platform admins): the filter and the cursor are the API's, and so is the page. Never an e-mail: the API does not return one. */
export default defineEventHandler((event) => {
  const query = parseShape(platformListQuery, getQuery(event));
  return callApi(event, (client, options) => client.agentsList(query, options));
});
