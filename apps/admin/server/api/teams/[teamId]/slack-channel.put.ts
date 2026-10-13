/** The PRODUCT_ADMIN of the team's product chooses (or with `null` clears) the team's Slack channel. */
export default defineEventHandler(async (event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  const body = parseShape(chooseSlackChannelBody, await readBody(event));
  return callApi(event, (client, options) => client.slackChannelsChooseTeamChannel(teamId, body, options));
});
