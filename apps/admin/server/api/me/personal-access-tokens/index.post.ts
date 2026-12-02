import { z } from 'zod';

/** The lifetimes the panel offers (ADR-0131 §3): 30, 90 or 365 days, or `null` for no expiry. The API decides the default and whether the organization allows a token. */
const createPersonalAccessTokenBody = z.object({ name: z.string().min(1).max(100), expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).optional() }).strict();

/**
 * Creates a personal access token for the signed-in agent. The answer carries its plaintext token, which exists ONLY here (the API stores a hash). Every `/api/**` answer is `no-store`
 * (`routeRules` in nuxt.config.ts), so no browser cache or proxy keeps it; a test pins that for this route. The panel shows the token once and keeps it nowhere.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(createPersonalAccessTokenBody, await readBody(event));
  return callApi(event, (client, options) => client.personalAccessTokensOwnCreate(body, options));
});
