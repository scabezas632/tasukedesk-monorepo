export default defineEventHandler(async (event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  await callApi(event, (client, options) => client.topicsArchive(topicId, options));
  return noContent(event);
});
