/** ADR-0054 §2-3: the Slack app of this self-hosted installation and the manifest to create it from (`GET /v1/installation/slack`), never a token. A hosted panel answers 404. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  return callApi(event, (client, options) => client.slackAppGet(options));
});
