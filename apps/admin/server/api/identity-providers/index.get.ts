/**
 * The identity providers of the organization (`GET /v1/identity-providers`, the organization's administrator), as the API returns them (never a secret or a private key), plus where
 * the API is reached from outside (`NUXT_TASUKE_API_PUBLIC_URL`, `null` when unknown) so the screen can name the public key set of `private_key_jwt`.
 */
export default defineEventHandler(async (event) => {
  const list = await callApi(event, (client, options) => client.identityProvidersList(options));
  return { ...list, apiPublicUrl: publicApiUrl(event) };
});
