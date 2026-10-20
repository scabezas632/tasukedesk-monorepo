/** ADR-0070: whether the organization shows the content of messages in integrations (`GET /v1/installation/integration-content`). A hosted panel answers 404. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsIntegrationContent(options));
});
