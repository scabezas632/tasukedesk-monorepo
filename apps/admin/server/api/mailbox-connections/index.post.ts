/** Finishes connecting a mailbox with what Google sent back to the callback page (`state`, `code`): the API checks the account is the mailbox and keeps the token sealed. */
export default defineEventHandler(async (event) => {
  const body = parseShape(completeMailboxConnectionBody, await readBody(event));
  return callApi(event, (client, options) => client.mailboxesComplete(body, options));
});
