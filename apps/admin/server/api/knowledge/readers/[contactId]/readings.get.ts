/** ADR-0170 §10: what a contact read in the academy of the products where the agent has a role in Desk. */
export default defineEventHandler((event) => {
  const { contactId } = parseShape(contactParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articleReadingsOfReader(contactId, options));
});
