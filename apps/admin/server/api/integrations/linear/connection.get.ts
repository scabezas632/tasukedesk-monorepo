/** ADR-0124 §1: whether the installation has a Linear app and the organization's connection (workspace, who connected it and when), never a token. TENANT_ADMIN only. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.linearConnectionState(options)));
