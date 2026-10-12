/**
 * ADR-0052 §5: the state of this self-hosted installation for its «Instalación» page (`GET /v1/installation/status`): the checks of `doctor` and the addresses to copy. The
 * organization's administrator only, which the API decides. A hosted panel has no such page: 404.
 */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.installationSettingsStatus(options));
});
