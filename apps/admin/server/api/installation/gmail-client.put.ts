/** ADR-0052 §5: saves the Gmail OAuth client; the API seals the secret, refuses it while GMAIL_OAUTH_* are set and disconnects the mailboxes of another client id. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(configureGmailClientBody, await readBody(event));
  return callApi(event, (client, options) => client.installationSettingsConfigureGmail(body, options));
});
