/** ADR-0079 §3: the brands, groups and custom statuses of the connected Zendesk account, for the mapping editor. */
export default defineEventHandler((event) => {
  noStore(event);
  return callApi(event, (client, options) => client.zendeskImportCatalog(options));
});
