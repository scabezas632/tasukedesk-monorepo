/**
 * ADR-0079 §5: the report of a run, JSON (the command's `--report` format, the default) or CSV, as a download with headers the BFF fixes. Ids, codes, counts and file names only
 * (golden rule 7). The SDK reads the whole answer (there is no streaming call for it yet), so the report is held once in memory here.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(zendeskRunParams, getRouterParams(event));
  const { format = 'json' } = parseShape(zendeskReportQuery, getQuery(event));
  const report = await callApi(event, (client, options) => client.zendeskImportReport(id, { format }, options));
  const body = typeof report === 'string' ? report : `${JSON.stringify(report, null, 2)}\n`;
  return zendeskDownload(event, body, format === 'csv' ? { contentType: 'text/csv', filename: `zendesk-import-${id}.csv` } : { contentType: 'application/json', filename: `zendesk-import-${id}.json` });
});
