/**
 * ADR-0079 §4: starts «Vista previa» (`dryRun: true`) or «Importar», optionally with the closed tickets. An import after a complete one is the cutover pass, which the API names
 * in `resumedFromRunId`. A run already active (409 `ZENDESK_IMPORT_RUN_ALREADY_ACTIVE`) and the other refusals are forwarded as they are.
 */
export default defineEventHandler(async (event) => {
  noStore(event);
  const body = parseShape(startZendeskRunBody, await readBody(event));
  return callApi(event, (client, options) => client.zendeskImportStart(body, options));
});
