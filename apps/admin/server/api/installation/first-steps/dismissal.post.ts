/** SP-13d: puts the first steps away for the organization. Single mode only. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  await callApi(event, (client, options) => client.installationSettingsDismiss(options));
  return noContent(event);
});
