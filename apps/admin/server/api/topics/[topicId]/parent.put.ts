export default defineEventHandler(async (event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  const body = parseShape(moveTopicBody, await readBody(event));
  await callApi(event, (client, options) => client.topicsMove(topicId, body, options));
  return noContent(event);
});
