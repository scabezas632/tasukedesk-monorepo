/**
 * Starts connecting a mailbox (ADR-0048 §2): the API answers where to send the browser, Google's consent screen, where the person signs in as the mailbox. Google comes
 * back to `/mailboxes/callback` of this panel.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(mailboxParams, getRouterParams(event));
  return callApi(event, (client, options) => client.mailboxesStart(id, options));
});
