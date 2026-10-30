/** Renames a tag (`PUT /v1/tags/{tagId}/name`, ADR-0091 §1): tickets and companies keep its id, so the new name shows everywhere. */
export default defineEventHandler(async (event) => {
  const { tagId } = parseShape(tagParams, getRouterParams(event));
  const body = parseShape(tagNameBody, await readBody(event));
  await callApi(event, (client, options) => client.tagsRename(tagId, body, options));
  return noContent(event);
});
