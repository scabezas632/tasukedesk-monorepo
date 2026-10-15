/** One contact of the directory (ADR-0057), with the name of its company; the e-mail only when the API gives it to this agent. */
export default defineEventHandler((event) => {
  const { contactId } = parseShape(contactParams, getRouterParams(event));
  return callApi(event, (client, options) => client.contactDirectoryRead(contactId, options));
});
