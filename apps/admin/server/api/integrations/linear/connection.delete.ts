/** ADR-0124 §1: disconnects the organization's Linear workspace; the API revokes its tokens at Linear. Idempotent. */
export default defineEventHandler(async (event) => {
  await callApi(event, (client, options) => client.linearConnectionDisconnect(options));
  return noContent(event);
});
