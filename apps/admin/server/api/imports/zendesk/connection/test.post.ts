/** ADR-0079 §2: tests the stored credentials again; the answer is the connection with how the test went (`lastTest`), whatever Zendesk answered. */
export default defineEventHandler(async (event) => {
  noStore(event);
  return zendeskConnectionView(await callApi(event, (client, options) => client.zendeskImportTestConnection(options)));
});
