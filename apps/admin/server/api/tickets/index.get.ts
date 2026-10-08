/** The inbox: `GET /v1/tickets` with the filters, sort and cursor of the query, for the agent of this request. The API decides what the agent may see. */
export default defineEventHandler((event) => {
  const query = parseShape(ticketListQuery, getQuery(event));
  return callApi(event, (client, options) => client.ticketsList(query, options));
});
