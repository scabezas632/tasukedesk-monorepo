/** SP-17: a page of the agent's notices with the unread count. The API decides whose they are and which tickets they may still see. */
export default defineEventHandler((event) => {
  const query = parseShape(notificationListQuery, getQuery(event));
  return callApi(event, (client, options) => client.myNotificationsList(query, options));
});
