/** SP-13d: turns just-in-time sign-in on in a provider for the administrator's own e-mail domain; the API applies every rule of the provider. Single mode only. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(enableJustInTimeBody, await readBody(event));
  return callApi(event, (client, options) => client.installationSettingsJustInTime(body, options));
});
