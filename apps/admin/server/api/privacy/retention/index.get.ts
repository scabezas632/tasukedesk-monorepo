/** ADR-0191 §6: how long the organization keeps its data, in a hosted panel too; the proposed periods while nobody saved them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.dataRetentionRead(options)));
