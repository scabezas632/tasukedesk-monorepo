/** ADR-0170 §10: how much the academy keeps of a contact, in each product the agent administers. */
export default defineEventHandler((event) => {
  const { contactId } = parseShape(contactParams, getRouterParams(event));
  return callApi(event, (client, options) => client.articleReadingsReader(contactId, options));
});
