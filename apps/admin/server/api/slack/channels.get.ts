/** The Slack channels the bot is a member of, to choose from (`GET /v1/slack/channels`); none while Slack is not connected. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.slackChannelsChannels(options)));
