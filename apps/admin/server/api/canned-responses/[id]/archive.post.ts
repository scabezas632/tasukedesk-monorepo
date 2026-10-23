/** Archives a quick reply (`POST /v1/canned-responses/{id}/archive`, ADR-0080 §8): it is no longer offered and frees its title and shortcut. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  await callApi(event, (client, options) => client.cannedResponsesArchive(id, options));
  return noContent(event);
});
