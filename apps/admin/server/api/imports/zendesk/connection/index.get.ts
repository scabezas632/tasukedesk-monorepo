/** ADR-0079 §2: the Zendesk connection of the organization (subdomain, address, request budget, when it was connected, its last test), or null. Never the token. */
export default defineEventHandler(async (event) => {
  noStore(event);
  const { connection } = await callApi(event, (client, options) => client.zendeskImportStatus(options));
  return { connection: connection === null ? null : zendeskConnectionView(connection) };
});
