/** The PRODUCT_ADMIN chooses (or with `null` clears) the Slack channel of the product. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(chooseSlackChannelBody, await readBody(event));
  return callApi(event, (client, options) => client.slackChannelsChooseProductChannel(productId, body, options));
});
