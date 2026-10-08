/**
 * Creates an API key. The answer carries its plaintext secret, which exists ONLY here (the API stores a hash). Every `/api/**` answer is `no-store` (`routeRules` in nuxt.config.ts), so no
 * browser cache or proxy keeps it; a test pins that for this route. The panel shows the secret once and keeps it nowhere.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(createApiKeyBody, await readBody(event));
  return callApi(event, (client, options) => client.apiKeysCreate(body, options));
});
