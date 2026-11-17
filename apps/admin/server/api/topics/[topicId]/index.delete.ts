/** ADR-0115 §2: deletes a topic no ticket has and with no subtopics; the API decides and its 409 is forwarded as it is. */
export default defineEventHandler(async (event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  await callApi(event, (client, options) => client.topicsDelete(topicId, options));
  return noContent(event);
});
