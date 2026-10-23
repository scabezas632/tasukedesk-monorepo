/** ADR-0079 §2: disconnects the organization's Zendesk account; the API deletes the sealed token. Idempotent. */
export default defineEventHandler(async (event) => {
  await callApi(event, (client, options) => client.zendeskImportDisconnect(options));
  return noContent(event);
});
