/** The identity providers of the organization (`GET /v1/identity-providers`, the organization's administrator), as the API returns them: never a secret or a private key. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.identityProvidersList(options)));
