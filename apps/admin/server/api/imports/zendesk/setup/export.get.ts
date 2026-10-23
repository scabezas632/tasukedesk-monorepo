/** ADR-0079 §3: the saved mapping as a file of the `import zendesk` command, a download with headers the BFF fixes. */
export default defineEventHandler(async (event) => {
  const mapping = await callApi(event, (client, options) => client.zendeskImportExportMapping(options));
  return zendeskDownload(event, `${JSON.stringify(mapping, null, 2)}\n`, { contentType: 'application/json', filename: 'zendesk-mapping.json' });
});
