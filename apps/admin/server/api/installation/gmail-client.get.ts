/** ADR-0052 §5: the Gmail OAuth client of this self-hosted installation (`GET /v1/installation/gmail-client`), never its secret. A hosted panel answers 404. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsGmailClient(options));
});
