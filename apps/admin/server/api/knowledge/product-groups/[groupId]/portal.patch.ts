/** ADR-0176 §3: what its administrator decides of it. Only what is sent changes; the API says what it still needs to be on. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(groupAcademyPortalBody, await readBody(event));
  await callApi(event, (client, options) => client.academyPortalsChangeOfGroup(groupId, body, options));
  return noContent(event);
});
