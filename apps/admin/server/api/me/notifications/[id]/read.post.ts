/** SP-17: one notice read (idempotent). A notice the agent may not see is a 404 the API decides. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(notificationParams, getRouterParams(event));
  await callApi(event, (client, options) => client.myNotificationsMarkRead(id, options));
  return noContent(event);
});
