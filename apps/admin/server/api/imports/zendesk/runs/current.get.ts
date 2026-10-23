/** ADR-0079 §5: the run the page opens on and polls while it is active (the active one, else the newest, else null). */
export default defineEventHandler((event) => {
  noStore(event);
  return callApi(event, (client, options) => client.zendeskImportCurrent(options));
});
