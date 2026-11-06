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

/** A provider's slug (`/v1/identity-providers`). */
const providerSlug = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);

/**
 * Body of `POST /v1/auth/oidc/authorizations` (ADR-0046 §3): the panel BFF starts a sign-in through one of the organization's OIDC or Google Workspace providers. The
 * redirect URI must be one the provider registered, exactly; an unknown organization or provider, or another redirect URI, is the generic 401 of any failed sign-in.
 */
export const startOidcSignInRequestSchema = z
  .object({
    provider: providerSlug,
    redirectUri: z.string().min(1).max(2048),
    tenant: tenantSlug.optional(),
    /**
     * ADR-0052: the one-time setup code of a self-hosted installation without an administrator (single mode only). The return of this sign-in makes the person the
     * administrator of the organization. A code that is not valid is the generic 401.
     */
    setupCode: z.string().min(1).max(128).optional(),
    /**
     * ADR-0069 §6: the link value of an agent invitation (256 random bits, base64url). The return of this sign-in links the verified identity to the invited agent. An
     * invitation that is not valid is the generic 401. Never together with `setupCode` (422).
     */
    invitation: z.string().min(43).max(128).optional(),
    /**
     * Ask the provider to show its account chooser (`prompt=select_account`), for a person who signed in with the wrong account. A yes or no only: the API writes the one
     * fixed prompt value itself, for the provider kinds that take it. Left out or false, no prompt is sent.
     */
    selectAccount: z.boolean().optional(),
  })
  .refine((start) => start.setupCode === undefined || start.invitation === undefined, { path: ['invitation'], error: 'validation.not_allowed' })
  .meta({ id: 'StartOidcSignInRequest' });
export type StartOidcSignInRequest = z.infer<typeof startOidcSignInRequestSchema>;

/** Where the BFF sends the browser, and until when the sign-in may be finished. The URL carries `state`, `nonce` and the PKCE challenge; nothing secret. */
export const oidcAuthorizationSchema = z
  .object({ authorizationUrl: z.string(), expiresAt: z.iso.datetime() })
  .meta({ id: 'OidcAuthorization' });
export type OidcAuthorization = z.infer<typeof oidcAuthorizationSchema>;

/**
 * Body of `POST /v1/auth/oidc/sessions`: what the provider sent the browser back with. The API redeems the code (it is the only OIDC client: ADR-0046 §3) and answers the
 * usual panel session (ADR-0040). Single use: a state presented again is the generic 401.
 */
export const completeOidcSignInRequestSchema = z
  .object({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) })
  .meta({ id: 'CompleteOidcSignInRequest' });
export type CompleteOidcSignInRequest = z.infer<typeof completeOidcSignInRequestSchema>;
