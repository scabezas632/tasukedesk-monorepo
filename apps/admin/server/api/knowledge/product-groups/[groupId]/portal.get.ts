/** The portal of the academy of a group (ADR-0176 §1), for the administrator of the organization. */
export default defineEventHandler((event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  return callApi(event, (client, options) => client.academyPortalsOfGroup(groupId, options));
});
