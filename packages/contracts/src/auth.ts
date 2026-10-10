import { z } from 'zod';

/**
 * The slug of the organization a sign-in is for (ADR-0046 §8), until the panel's subdomain names it. Optional: without it, single mode signs in to its default
 * organization. A slug no organization has gets the same 401 as any failed sign-in, so nobody can learn which organizations exist.
 */
const tenantSlug = z.string().min(1).max(63);

/**
 * Body of `POST /v1/auth/exchange` (ADR-0016): a token of an agent identity provider of the organization, which the body may name (`tenant`). The size cap is a
 * cheap guard before any parsing; real tokens are far smaller.
 */
export const exchangeTokenRequestSchema = z
  .object({ subjectToken: z.string().min(1).max(8192), tenant: tenantSlug.optional() })
  .meta({ id: 'ExchangeTokenRequest' });
export type ExchangeTokenRequest = z.infer<typeof exchangeTokenRequestSchema>;

/** Tasuke agent access token (RFC 6750 shape). No refresh token: callers exchange again. Roles are never in it. */
export const accessTokenSchema = z
  .object({
    accessToken: z.string(),
    tokenType: z.literal('Bearer'),
    /** Seconds until it expires. */
    expiresIn: z.number().int().positive(),
  })
  .meta({ id: 'AccessToken' });
export type AccessToken = z.infer<typeof accessTokenSchema>;

/** Body of `POST /v1/auth/sessions` (ADR-0040): the same as the exchange's, a token of an agent identity provider of the organization, which it may name. */
export const openSessionRequestSchema = z
  .object({ subjectToken: z.string().min(1).max(8192), tenant: tenantSlug.optional() })
  .meta({ id: 'OpenSessionRequest' });
export type OpenSessionRequest = z.infer<typeof openSessionRequestSchema>;

/** Body of `POST /v1/auth/sessions/refresh`. The token is opaque: the API says nothing about why a token is refused, so its shape is not checked here. */
export const refreshSessionRequestSchema = z
  .object({ refreshToken: z.string().min(1).max(2048) })
  .meta({ id: 'RefreshSessionRequest' });
export type RefreshSessionRequest = z.infer<typeof refreshSessionRequestSchema>;

/** Body of `POST /v1/auth/sessions/revocation` (the logout of the panel). The current refresh token or a retired one of the session. */
export const revokeSessionRequestSchema = z
  .object({ refreshToken: z.string().min(1).max(2048) })
  .meta({ id: 'RevokeSessionRequest' });
export type RevokeSessionRequest = z.infer<typeof revokeSessionRequestSchema>;

/**
 * A session of the panel BFF (ADR-0040): the access token of the exchange plus a refresh token that rotates, and when the session ends at the latest. SERVER-ONLY: the refresh
 * token lives in the BFF's encrypted httpOnly session and never reaches a browser. Roles are never in it.
 */
export const agentSessionSchema = z
  .object({
    accessToken: z.string(),
    tokenType: z.literal('Bearer'),
    /** Seconds until the access token expires. */
    expiresIn: z.number().int().positive(),
    /** Opaque (`tsr_...`), shown once and replaced by every refresh: the previous one stops working. */
    refreshToken: z.string(),
    /** The latest the session can last whatever the refreshes (the access token of the last refresh may outlive it by its own lifetime). */
    sessionExpiresAt: z.iso.datetime(),
  })
  .meta({ id: 'AgentSession' });
export type AgentSession = z.infer<typeof agentSessionSchema>;
