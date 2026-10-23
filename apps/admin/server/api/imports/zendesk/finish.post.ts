/** ADR-0079 §7: «Terminar migración». The API deletes the sealed token and keeps the mapping and the runs as read-only history. */
export default defineEventHandler(async (event) => {
  await callApi(event, (client, options) => client.zendeskImportFinish(options));
  return noContent(event);
});
