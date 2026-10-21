/** ADR-0072 §5: «Conservar los adjuntos» of the organization (`GET /v1/installation/attachment-retention`); the defaults, not configured, while never saved. A hosted panel answers 404. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsAttachmentRetention(options));
});
