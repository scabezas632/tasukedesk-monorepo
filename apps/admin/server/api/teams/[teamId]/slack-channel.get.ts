/** The Slack channel of a team, where each escalation to it gets a thread (docs/06): the members of its product read it. */
export default defineEventHandler((event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  return callApi(event, (client, options) => client.slackChannelsTeamChannel(teamId, options));
});
