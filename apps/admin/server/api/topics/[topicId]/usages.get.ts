/** ADR-0115 §2: where a topic is used, read before deleting it (tickets and subtopics block; quick replies, rules and the survey lose it). */
export default defineEventHandler((event) => {
  const { topicId } = parseShape(topicParams, getRouterParams(event));
  return callApi(event, (client, options) => client.topicsUsages(topicId, options));
});
