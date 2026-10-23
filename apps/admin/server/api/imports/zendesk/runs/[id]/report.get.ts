/**
 * ADR-0079 §5: the report of a run, JSON (the command's `--report` format, the default) or CSV, streamed through as the API writes it (the SDK's raw response, never held
 * here) with headers the BFF fixes. Ids, codes, counts and file names only (golden rule 7). A refusal is forwarded like any other.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(zendeskRunParams, getRouterParams(event));
  const { format = 'json' } = parseShape(zendeskReportQuery, getQuery(event));
  const response = await callApi(event, (client, options) => client.zendeskImportReportOpen(id, { format }, options));
  zendeskDownloadHeaders(event, format === 'csv' ? { contentType: 'text/csv', filename: `zendesk-import-${id}.csv` } : { contentType: 'application/json', filename: `zendesk-import-${id}.json` });
  if (response.body === null) return '';
  return sendStream(event, response.body);
});
