/** ADR-0079 §3: the setup of the import (the mapping, when it was saved, whether a run can start, when the migration finished), or null while none was saved. */
export default defineEventHandler((event) => {
  noStore(event);
  return callApi(event, (client, options) => client.zendeskImportSetup(options));
});
