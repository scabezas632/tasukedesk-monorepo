/** Restores an archived quick reply (`POST /v1/canned-responses/{id}/restore`, ADR-0080 §8), unless another active one of its owner took its title or shortcut. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  await callApi(event, (client, options) => client.cannedResponsesRestore(id, options));
  return noContent(event);
});
