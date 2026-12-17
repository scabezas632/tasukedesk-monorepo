import { z } from 'zod';
import { mcpOAuthClientIdSchema } from './mcp.js';

/**
 * ADR-0103 §4: the panel paths the authorization endpoint sends the browser to, relative to the organization's address (the panel and `/v1` share it, §8), so
 * the API never copies the `Host` header. `consent` carries `?transaction=<reference>`; `error` carries `?reference=<opaque id>` that the API logged with the
 * reason, for an operator to find; the screen itself is ONE generic error (§8), whatever failed.
 */
export const MCP_AUTHORIZATION_PANEL_PATHS = { consent: '/oauth/consent', error: '/oauth/error' } as const;

/**
 * The browser binding of an authorization in progress: `/v1/oauth/authorize` sets a cookie named `mcpAuthorizationBrowserCookieOf(transaction)` (Secure,
 * HttpOnly, SameSite=Lax, `Path=/`, as long as the transaction lives) on the browser that started it, and every call of the consent API must carry its value in
 * `MCP_AUTHORIZATION_BROWSER_HEADER` (the panel BFF reads the cookie of the same browser and forwards it, server to server). Without it, whoever saw the
 * transaction reference (a URL in a log, the history, a screenshot) could sign in as themselves and connect someone else's AI client. The API keeps only its
 * digest. This is the prefix of the name; the `__Host-` prefix keeps it Secure, host-only and on `/`.
 */
export const MCP_AUTHORIZATION_BROWSER_COOKIE = '__Host-tasuke-mcp-authorization';
/** How many leading characters of the transaction reference name its cookie: enough to tell apart the authorizations of one browser, nothing the URL does not show. */
const BROWSER_COOKIE_TAG_LENGTH = 12;
/**
 * The name of the binding cookie of ONE transaction: one cookie per authorization, so two started in the same browser (two Claude windows, Claude and Claude
 * Code) never overwrite each other's binding. The panel BFF reads the cookie of the transaction in the consent URL.
 */
export const mcpAuthorizationBrowserCookieOf = (transaction: string): string => `${MCP_AUTHORIZATION_BROWSER_COOKIE}-${transaction.slice(0, BROWSER_COOKIE_TAG_LENGTH)}`;
/** The request header the panel BFF forwards the value of the transaction's binding cookie in. */
export const MCP_AUTHORIZATION_BROWSER_HEADER = 'x-tasuke-mcp-browser';
/** The value of the browser binding: 256 random bits, base64url. */
export const mcpBrowserBindingSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * ADR-0103 §3, ADR-0104 §2: the scopes of the MCP: `mcp:tickets`, the facts of every tool, and one per kind of ticket content built so far (`mcp:conversation`,
 * the public conversation; `mcp:internal-notes`, the internal notes; `mcp:escalation-dialogue`, the escalation dialogue; `mcp:ticket-data`, the tags and custom field values; `mcp:attachments`, the content of the attachments of the messages the client may already read, ADR-0157 §1; `mcp:reply`, answering a ticket's customer as the agent, ADR-0153 §4; `mcp:edit`, `mcp:note`, `mcp:escalate` and `mcp:linear`, the four action groups of ADR-0156 §7), each asked for apart in the consent.
 */
export const MCP_OAUTH_SCOPES = ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue', 'mcp:ticket-data', 'mcp:attachments', 'mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear'] as const;

/** The opaque reference of an authorization in progress, as the panel received it in the consent URL. */
export const mcpTransactionPathSchema = z.strictObject({ transaction: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/) });
export type McpTransactionPath = z.infer<typeof mcpTransactionPathSchema>;

/**
 * `GET /v1/oauth/transactions/{transaction}`: what the consent screen shows (ADR-0103 §7). `AWAITING_SIGN_IN`: the panel starts the sign-in first (always, even
 * with a panel session: the grant keeps the provider it was authorized with). `AWAITING_CONSENT`: the identity is bound; the agent approves or denies.
 */
export const mcpConsentSchema = z
  .object({
    status: z.enum(['AWAITING_SIGN_IN', 'AWAITING_CONSENT']),
    /** The `mcpClients` entry of the OAuth client, so the panel can show its localized name (ADR-0133 §1); optional for an older API that does not send it. */
    client: mcpOAuthClientIdSchema.optional(),
    clientName: z.string(),
    redirectHost: z.string(),
    organizationName: z.string().nullable(),
    agentName: z.string().nullable(),
    scopes: z.array(z.enum(MCP_OAUTH_SCOPES)),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'McpConsent' });
export type McpConsent = z.infer<typeof mcpConsentSchema>;

/**
 * `POST /v1/oauth/transactions/{transaction}/sign-in`: starts the sign-in at one of the organization's OIDC providers with the purpose `MCP_AUTHORIZATION`
 * (ADR-0103 §2 step 2). The redirect URI is the panel's callback, already registered at the provider. Answers `OidcAuthorization`.
 */
export const startMcpSignInRequestSchema = z
  .strictObject({ provider: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/), redirectUri: z.string().min(1).max(2048), selectAccount: z.boolean().optional() })
  .meta({ id: 'StartMcpSignInRequest' });
export type StartMcpSignInRequest = z.infer<typeof startMcpSignInRequestSchema>;

/**
 * `POST /v1/oauth/transactions/{transaction}/identity`: what the provider sent the browser back with (the panel's callback knows, from its own sealed state, that
 * this sign-in was for an MCP authorization). Binds the identity; opens NO panel session.
 */
export const bindMcpSignInRequestSchema = z
  .strictObject({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) })
  .meta({ id: 'BindMcpSignInRequest' });
export type BindMcpSignInRequest = z.infer<typeof bindMcpSignInRequestSchema>;

/**
 * `POST /v1/oauth/transactions/{transaction}/bridge-identity`: the token the product-users bridge sent the browser back to the bridge's panel callback with,
 * for a sign-in that the panel's sealed state says was for an MCP authorization (ADR-0103 §2 step 2: «El puente funciona igual, con su propio callback»). Binds
 * the identity; opens NO panel session. The token is single use.
 */
export const bindMcpBridgeSignInRequestSchema = z.strictObject({ token: z.string().min(1).max(8192) }).meta({ id: 'BindMcpBridgeSignInRequest' });
export type BindMcpBridgeSignInRequest = z.infer<typeof bindMcpBridgeSignInRequestSchema>;

/** The CSRF token of the consent (ADR-0103 §2 step 4), shown once: the panel keeps it in its sealed state and sends it with the decision. */
export const mcpSignInBoundSchema = z.object({ csrfToken: z.string() }).meta({ id: 'McpSignInBound' });
export type McpSignInBound = z.infer<typeof mcpSignInBoundSchema>;

/** `POST /v1/oauth/transactions/{transaction}/approval` and `/denial`: the agent's decision, with the CSRF token bound to the transaction. */
export const mcpConsentDecisionRequestSchema = z.strictObject({ csrfToken: z.string().min(1).max(256) }).meta({ id: 'McpConsentDecisionRequest' });
export type McpConsentDecisionRequest = z.infer<typeof mcpConsentDecisionRequestSchema>;

/**
 * `POST /v1/oauth/transactions/{transaction}/denial`: the agent declines, or cancels before signing in (no CSRF token exists yet then). Once an identity is bound,
 * the CSRF token is required, as for the approval.
 */
export const mcpConsentDenialRequestSchema = z.strictObject({ csrfToken: z.string().min(1).max(256).optional() }).meta({ id: 'McpConsentDenialRequest' });
export type McpConsentDenialRequest = z.infer<typeof mcpConsentDenialRequestSchema>;

/** Where the panel sends the browser after a decision: the AI client's redirect URI with `code`, `state` and `iss`, or with `error=access_denied`. */
export const mcpConsentDecisionSchema = z.object({ redirectTo: z.string() }).meta({ id: 'McpConsentDecision' });
export type McpConsentDecision = z.infer<typeof mcpConsentDecisionSchema>;

/** RFC 8414 metadata of the organization's authorization server (ADR-0103 §4). */
export const oauthAuthorizationServerMetadataSchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  revocation_endpoint: z.string(),
  response_types_supported: z.array(z.string()),
  grant_types_supported: z.array(z.string()),
  code_challenge_methods_supported: z.array(z.string()),
  token_endpoint_auth_methods_supported: z.array(z.string()),
  revocation_endpoint_auth_methods_supported: z.array(z.string()),
  scopes_supported: z.array(z.string()),
  client_id_metadata_document_supported: z.boolean(),
  authorization_response_iss_parameter_supported: z.boolean(),
});
export type OAuthAuthorizationServerMetadata = z.infer<typeof oauthAuthorizationServerMetadataSchema>;

/** RFC 9728 Protected Resource Metadata of the organization's MCP resource (ADR-0103 §4): `resource` is exactly the URL the agent types. */
export const oauthProtectedResourceMetadataSchema = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()).length(1),
  scopes_supported: z.array(z.string()),
  bearer_methods_supported: z.array(z.literal('header')),
  resource_name: z.string(),
});
export type OAuthProtectedResourceMetadata = z.infer<typeof oauthProtectedResourceMetadataSchema>;

/**
 * `POST /v1/mcp-signing-keys/rotation` (ADR-0103 §3, Firma): the key that signs the organization's MCP access tokens next and from when. A rotation starts
 * signing after a 10-minute grace; the first key of an organization signs at once.
 */
export const mcpSigningKeyRotationSchema = z.strictObject({ kid: z.string(), signsFrom: z.iso.datetime() }).meta({ id: 'McpSigningKeyRotation' });
export type McpSigningKeyRotation = z.infer<typeof mcpSigningKeyRotationSchema>;

/**
 * One of the agent's OAuth grants in «IAs conectadas» (ADR-0103 §7): the client, the name of its entry in the closed list, when it was connected and when the
 * client last renewed its access (`null` before the first renewal). Never the provider's subject, a token or a hash. Slackbot is never one (no grant per agent).
 */
export const ownMcpGrantSchema = z
  .object({ id: z.uuid(), client: mcpOAuthClientIdSchema, clientName: z.string(), connectedAt: z.iso.datetime(), lastActiveAt: z.iso.datetime().nullable() })
  .meta({ id: 'OwnMcpGrant' });
export type OwnMcpGrant = z.infer<typeof ownMcpGrantSchema>;

export const ownMcpGrantsSchema = z.object({ items: z.array(ownMcpGrantSchema) }).meta({ id: 'OwnMcpGrants' });
export type OwnMcpGrants = z.infer<typeof ownMcpGrantsSchema>;

/** The grant a path names, as the caller typed it: the use case canonicalizes it, and anything that is no id of theirs is not found. */
export const ownMcpGrantPathSchema = z.strictObject({ grantId: z.string().min(1).max(64) });
export type OwnMcpGrantPath = z.infer<typeof ownMcpGrantPathSchema>;
