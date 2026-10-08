export default defineEventHandler(async (event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  await callApi(event, (client, options) => client.topicsRename(topicId, body, options));
  return noContent(event);
});
