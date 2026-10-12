/** The support mailboxes the agent manages (`GET /v1/mailboxes`, ADR-0048 §3): configuration and the state of their connection, never a token. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mailboxesList(options)));
