/** Rotates the client key of a `private_key_jwt` provider: the API publishes a new key at once and lets it sign after its grace (docs/09). Answers its `kid`, never a private key. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(identityProviderParams, getRouterParams(event));
  return callApi(event, (client, options) => client.identityProvidersRotateKey(id, options));
});
