/** Edits a provider. Without `clientSecret` the API keeps the stored one; the issuer never changes (409 IDENTITY_PROVIDER_ISSUER_IMMUTABLE). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(identityProviderParams, getRouterParams(event));
  const body = parseShape(updateIdentityProviderBody, await readBody(event));
  await callApi(event, (client, options) => client.identityProvidersUpdate(id, body, options));
  return noContent(event);
});
