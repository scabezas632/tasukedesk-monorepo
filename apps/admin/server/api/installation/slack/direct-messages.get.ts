/** ADR-0140 §5: whether the organization lets Slack direct messages out (`GET /v1/installation/slack-direct-messages`). A hosted panel answers 404. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsSlackDirectMessages(options));
});
