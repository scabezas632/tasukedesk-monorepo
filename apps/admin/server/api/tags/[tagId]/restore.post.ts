/** Restores an archived tag (`POST /v1/tags/{tagId}/restore`, ADR-0091 §1): it is offered again, with its name. */
export default defineEventHandler(async (event) => {
  const { tagId } = parseShape(tagParams, getRouterParams(event));
  await callApi(event, (client, options) => client.tagsRestore(tagId, options));
  return noContent(event);
});
