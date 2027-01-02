/** ADR-0191 §6, §7: what could not be erased outside of the tickets whose period was over. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.expiredCopiesList(options)));
