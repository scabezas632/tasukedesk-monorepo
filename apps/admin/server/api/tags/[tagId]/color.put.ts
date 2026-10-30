/** Changes the color of a tag to one of the palette, or takes it away with `null` (`PUT /v1/tags/{tagId}/color`, ADR-0091 §1). */
export default defineEventHandler(async (event) => {
  const { tagId } = parseShape(tagParams, getRouterParams(event));
  const body = parseShape(tagColorBody, await readBody(event));
  await callApi(event, (client, options) => client.tagsRecolor(tagId, body, options));
  return noContent(event);
});
