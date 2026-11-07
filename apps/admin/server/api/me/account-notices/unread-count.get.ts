/** How many account notices are unread: the bell's badge adds it to the ticket notices' count. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.myAccountNoticesUnreadCount(options)));
