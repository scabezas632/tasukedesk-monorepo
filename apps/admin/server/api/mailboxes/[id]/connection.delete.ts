/** Disconnects a mailbox: the API revokes the grant at Google; intake stops and replies wait until it is connected again. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(mailboxParams, getRouterParams(event));
  await callApi(event, (client, options) => client.mailboxesDisconnect(id, options));
  return noContent(event);
});
