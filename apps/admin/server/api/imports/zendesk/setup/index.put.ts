/** ADR-0079 §3: saves the mapping of the editor whole. What Tasuke refuses of it (`ZENDESK_IMPORT_SETUP_REFUSED`, with the section and the reason) is the API's to say. */
export default defineEventHandler(async (event) => {
  noStore(event);
  const body = parseShape(saveZendeskSetupBody, await readBody(event));
  return callApi(event, (client, options) => client.zendeskImportSave(body, options));
});
