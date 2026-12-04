/** ADR-0140 §3, §5: whether this agent can receive Slack direct messages (`AVAILABLE`), or why not (the organization has them off, or Slack has no user for their e-mail). 503 when Slack cannot be reached. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.slackDirectMessagesRead(options)));
