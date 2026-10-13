/** The Slack channel of a product, where each ticket gets a thread (docs/06): its members read it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.slackChannelsProductChannel(productId, options));
});
