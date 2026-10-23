/**
 * ADR-0079 §3: imports a mapping file of the `import zendesk` command, the body as it is (the browser reads the file and sends its JSON). A body over the cap is refused before it
 * is read; the API checks the mapping as it checks a save.
 */
export default defineEventHandler(async (event) => {
  noStore(event);
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (!Number.isFinite(length) || length > MAX_ZENDESK_MAPPING_BYTES) throw createError({ statusCode: 413, data: { code: 'ZENDESK_MAPPING_TOO_LARGE' } });
  const mapping = parseShape(zendeskMappingBody, await readBody(event));
  return callApi(event, (client, options) => client.zendeskImportImportSetup(mapping, options));
});
