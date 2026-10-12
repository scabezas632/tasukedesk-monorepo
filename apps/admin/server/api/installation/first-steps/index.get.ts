/** SP-13d: the «Primeros pasos» of the installation, each done or pending from the organization's state (`GET /v1/installation/first-steps`). Single mode only. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsFirstSteps(options));
});
