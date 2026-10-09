export default defineEventHandler(async (event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  await callApi(event, (client, options) => client.topicsRestore(topicId, options));
  return noContent(event);
});
