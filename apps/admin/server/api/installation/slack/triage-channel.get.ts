/** The Slack channel where tickets in triage are announced (docs/06, ADR-0018), a platform setting of the «Instalación» page. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.slackTriageChannelGet(options));
});
