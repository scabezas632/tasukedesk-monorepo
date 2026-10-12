/** The products a ticket in triage can be classified into (ADR-0018): every product of the organization that takes tickets. For the triage team; the API refuses anyone else. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.triageProducts(options)));
