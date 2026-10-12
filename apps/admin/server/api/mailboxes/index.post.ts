/** Registers a support mailbox: a product's, or the default one of the organization (`productId: null`, its mail goes to triage). Who may is the API's. */
export default defineEventHandler(async (event) => {
  const body = parseShape(registerMailboxBody, await readBody(event));
  return callApi(event, (client, options) => client.mailboxesRegister(body, options));
});
