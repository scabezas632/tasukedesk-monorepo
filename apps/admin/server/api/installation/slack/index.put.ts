/** ADR-0054 §3: saves the bot token and the app-level token; the API validates them with Slack and seals them. Neither is ever answered back. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(connectSlackAppBody, await readBody(event));
  return callApi(event, (client, options) => client.slackAppConnect(body, options));
});
