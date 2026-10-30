/** Archives a tag (`POST /v1/tags/{tagId}/archive`, ADR-0091 §1): it is no longer offered, and stays on the tickets and companies that have it. */
export default defineEventHandler(async (event) => {
  const { tagId } = parseShape(tagParams, getRouterParams(event));
  await callApi(event, (client, options) => client.tagsArchive(tagId, options));
  return noContent(event);
});
