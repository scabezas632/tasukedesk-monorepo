/** SP-17: every notice of the agent read (idempotent). */
export default defineEventHandler(async (event) => {
  await callApi(event, (client, options) => client.myNotificationsMarkAllRead(options));
  return noContent(event);
});
