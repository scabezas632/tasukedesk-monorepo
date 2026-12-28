/** ADR-0176 §3, «Una vista previa»: the welcome as the API draws it with what is being written. It saves nothing. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(groupAcademyPortalPreviewBody, await readBody(event));
  return pagePreview(event, await callApi(event, (client, options) => client.academyPortalsPreviewOfGroup(groupId, body, options)));
});
