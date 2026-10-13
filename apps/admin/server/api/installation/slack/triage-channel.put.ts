/** Chooses (or with `null` clears) the triage channel; the organization administrator only, decided by the API. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(chooseSlackChannelBody, await readBody(event));
  return callApi(event, (client, options) => client.slackTriageChannelChoose(body, options));
});
