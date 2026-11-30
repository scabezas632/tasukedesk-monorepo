/** ADR-0124 §1: the teams of the connected workspace, read live from Linear, to link a product to one. 409 `LINEAR_LOOKUP_TOO_LARGE` past what the API lists. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.linearLookupsTeams(options)));
