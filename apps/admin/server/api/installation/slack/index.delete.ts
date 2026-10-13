/** ADR-0054 §3: removes the tokens of the Slack app: Slack is off for the installation (ADR-0037). */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  await callApi(event, (client, options) => client.slackAppDisconnect(options));
  return noContent(event);
});
