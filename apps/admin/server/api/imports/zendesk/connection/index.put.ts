/**
 * ADR-0079 §2: connects the organization's Zendesk account. The API tests the credentials and seals the token; the BFF passes it on once, keeps it nowhere and answers the
 * connection without it. A refusal (`ZENDESK_CONNECTION_REFUSED` with its field and reason, `SECRET_SEALING_NOT_CONFIGURED`...) is forwarded as it is.
 */
export default defineEventHandler(async (event) => {
  noStore(event);
  const body = parseShape(connectZendeskBody, await readBody(event));
  return zendeskConnectionView(await callApi(event, (client, options) => client.zendeskImportConnect(body, options)));
});
