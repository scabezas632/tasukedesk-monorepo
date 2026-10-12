/** Replaces the aliases of a mailbox and whether its replies carry the subaddressed Reply-To (ADR-0048 §8). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(mailboxParams, getRouterParams(event));
  const body = parseShape(updateMailboxBody, await readBody(event));
  await callApi(event, (client, options) => client.mailboxesUpdate(id, body, options));
  return noContent(event);
});
