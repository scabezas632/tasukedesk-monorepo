/** SP-17: how many unread notices the agent has, what the bell polls. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.myNotificationsUnreadCount(options)));
