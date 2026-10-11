/** Creates a provider of the organization. The client secret, when there is one, passes through to the API and is never answered back (ADR-0046 §4). */
export default defineEventHandler(async (event) => {
  const body = parseShape(createIdentityProviderBody, await readBody(event));
  return callApi(event, (client, options) => client.identityProvidersCreate(body, options));
});
