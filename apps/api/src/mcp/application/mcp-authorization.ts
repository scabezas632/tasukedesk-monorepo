import type { AgentActors } from '../../shared/application/agent-actors.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { RateLimitedError } from '../../identity/domain/identity.errors.js';
import { McpAuthorizationFailedError } from '../domain/mcp-authorization.errors.js';
import type { McpAuthorizationFailureReason } from '../domain/mcp-authorization.errors.js';
import { mcpOAuthClientOf, redirectAllowed, redirectHostOf, scopesWithin } from '../domain/mcp-oauth-clients.js';
import type { McpOAuthClientId, McpScope } from '../domain/mcp-oauth-clients.js';
import { isS256Challenge } from './pkce.js';
import { mcpResourceOf } from './ports/mcp-authorization.js';
import type {
  AgentSignIn,
  AgentSignInRefusal,
  McpAuthorizationCodeStore,
  McpAuthorizationTransaction,
  McpAuthorizationTransactionStore,
  McpAuthorizedIdentity,
  McpClientEnablement,
  McpConsentDirectory,
  McpOAuthSecrets,
  McpOrganization,
  McpTenantEntry,
} from './ports/mcp-authorization.js';

/** How long an authorization waits for its sign-in and consent: as long as a sign-in attempt lives at the provider's door. */
export const MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS = 600;
/** ADR-0103 §4: an authorization code lives 60 s at most. */
export const MCP_AUTHORIZATION_CODE_TTL_SECONDS = 60;
/** The longest client `state` kept (it is the client's opaque value, returned as sent). */
const MAX_STATE_LENGTH = 512;

const failed = (reason: McpAuthorizationFailureReason): Result<never, McpAuthorizationFailedError> => Err(new McpAuthorizationFailedError(reason));
const after = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);

/** The query of `GET /v1/oauth/authorize` (RFC 6749 §4.1.1, RFC 7636, RFC 8707), as the client sent it: nothing is trusted yet. */
export interface McpAuthorizationRequest {
  readonly responseType?: string | undefined;
  readonly clientId?: string | undefined;
  readonly redirectUri?: string | undefined;
  readonly codeChallenge?: string | undefined;
  readonly codeChallengeMethod?: string | undefined;
  readonly resource?: string | undefined;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}

export interface McpAuthorizationDeps {
  readonly transactions: McpAuthorizationTransactionStore;
  readonly codes: McpAuthorizationCodeStore;
  readonly secrets: McpOAuthSecrets;
  readonly clients: McpClientEnablement;
  readonly tenants: McpTenantEntry;
  readonly signIn: AgentSignIn;
  readonly agents: AgentActors;
  readonly directory: McpConsentDirectory;
  readonly clock: Clock;
  /** Plan B (ADR-0103 §5): a pre-registered public client id for the Claude entry, when the installation configured one. */
  readonly preRegisteredClaudeClientId?: string;
}

/** What the consent screen shows (ADR-0103 §7). `agent` is `null` until the sign-in bound an identity. */
export interface McpConsentView {
  readonly status: 'AWAITING_SIGN_IN' | 'AWAITING_CONSENT';
  readonly client: McpOAuthClientId;
  readonly clientName: string;
  readonly redirectHost: string;
  readonly organizationName: string | null;
  readonly agentName: string | null;
  readonly scopes: readonly McpScope[];
  readonly expiresAt: Date;
}

export type McpSignInError = McpAuthorizationFailedError | RateLimitedError;

/**
 * The authorization endpoint and the consent it leads to (ADR-0103 §2, §4, §7). Every refusal is the one `McpAuthorizationFailedError` (its reason for the log
 * only, §8), except a sign-in's rate limit (429). The order of the checks of `/v1/oauth/authorize` follows RFC 6749 §4.1.2.1: the client and its redirect first.
 */
export class McpAuthorization {
  constructor(private readonly deps: McpAuthorizationDeps) {}

  /**
   * Step 1: validates the request against the closed client list, its exact redirect, PKCE S256, the organization's resource and the scopes; the client must be
   * enabled in `mcpClients`. Keeps the transaction and answers its reference (in the clear only here: the panel's URL carries it) and the browser binding the
   * endpoint sets as a cookie on the browser that called it: every later step must present it.
   */
  async start(
    organization: Option<McpOrganization>,
    request: McpAuthorizationRequest,
  ): Promise<Result<{ readonly transaction: string; readonly browserBinding: string }, McpAuthorizationFailedError>> {
    if (organization.isNone()) return failed('UNKNOWN_ORGANIZATION');
    const { tenantId, origin } = organization.unwrap();
    const client = request.clientId === undefined ? undefined : mcpOAuthClientOf(request.clientId, this.deps.preRegisteredClaudeClientId);
    if (client === undefined) return failed('UNKNOWN_CLIENT');
    if (request.redirectUri === undefined || !redirectAllowed(client, request.redirectUri)) return failed('REDIRECT_URI_NOT_ALLOWED');
    if (request.responseType !== 'code') return failed('UNSUPPORTED_RESPONSE_TYPE');
    if (request.codeChallengeMethod !== 'S256' || request.codeChallenge === undefined || !isS256Challenge(request.codeChallenge)) return failed('PKCE_REQUIRED');
    if (request.resource !== mcpResourceOf(origin)) return failed('RESOURCE_MISMATCH');
    const scopes = scopesWithin(request.scope);
    if (scopes === undefined) return failed('INVALID_SCOPE');
    if (request.state === undefined || request.state === '' || request.state.length > MAX_STATE_LENGTH) return failed('STATE_REQUIRED');
    if (!(await this.deps.clients.isEnabled(client.mcpClient))) return failed('CLIENT_DISABLED');
    const reference = this.deps.secrets.random();
    const browserBinding = this.deps.secrets.random();
    const now = this.deps.clock.now();
    await this.deps.transactions.save({
      idHash: this.deps.secrets.digestOf(reference),
      tenantId,
      clientId: client.clientId,
      mcpClient: client.mcpClient,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      state: request.state,
      scopes,
      resource: mcpResourceOf(origin),
      issuer: origin,
      createdAt: now,
      expiresAt: after(now, MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS),
      browserHash: this.deps.secrets.digestOf(browserBinding),
    });
    return Ok({ transaction: reference, browserBinding });
  }

  /** What the consent shows. The transaction names its organization, which is entered here. */
  async consent(reference: string, browser: string | undefined): Promise<Result<McpConsentView, McpAuthorizationFailedError>> {
    const found = await this.live(reference, browser);
    if (found.isErr()) return found;
    const transaction = found.unwrap();
    const client = mcpOAuthClientOf(transaction.clientId, this.deps.preRegisteredClaudeClientId);
    if (client === undefined) return failed('UNKNOWN_CLIENT'); // the list changed under a transaction in flight
    const identity = transaction.identity;
    return Ok({
      status: identity === undefined ? 'AWAITING_SIGN_IN' : 'AWAITING_CONSENT',
      client: client.mcpClient,
      clientName: client.clientName,
      redirectHost: redirectHostOf(transaction.redirectUri),
      organizationName: (await this.deps.directory.organizationName(transaction.tenantId)) ?? null,
      agentName: identity === undefined ? null : ((await this.deps.directory.agentDisplayName(identity.agentId)) ?? null),
      scopes: transaction.scopes,
      expiresAt: transaction.expiresAt,
    });
  }

  /**
   * Step 2: starts the sign-in at one of the organization's providers, with the purpose of this authorization (the provider returns to the panel's callback,
   * already registered). Always through the provider, even with a panel session open, so the grant keeps the provider and identity it was authorized with.
   */
  async startSignIn(input: {
    readonly reference: string;
    readonly browser: string | undefined;
    readonly provider: string;
    readonly redirectUri: string;
    readonly redirectOrigin?: (issuer: string) => string | undefined;
    readonly selectAccount?: boolean;
  }): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: Date }, McpSignInError>> {
    const found = await this.live(input.reference, input.browser);
    if (found.isErr()) return found;
    const transaction = found.unwrap();
    if (transaction.identity !== undefined) return failed('TRANSACTION_SIGNED_IN');
    const redirectOrigin = input.redirectOrigin?.(transaction.issuer);
    const started = await this.deps.signIn.start({
      tenantId: transaction.tenantId,
      reference: transaction.idHash,
      provider: input.provider,
      redirectUri: input.redirectUri,
      ...(redirectOrigin !== undefined && { redirectOrigin }),
      ...(input.selectAccount === true && { selectAccount: true }),
    });
    if (!started.ok) return refusalOf(started);
    return Ok({ authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt });
  }

  /**
   * Steps 2-3: the provider sent the browser back; the identity context redeems the code and maps the verified identity to an ACTIVE agent (or the one JIT
   * provisioning creates), WITHOUT opening a panel session, and the identity is bound to this transaction. Answers the CSRF token of the consent (step 4), in
   * the clear only here: the panel keeps it in its own sealed state.
   */
  async bindSignIn(input: { readonly reference: string; readonly browser: string | undefined; readonly state: string; readonly code: string }): Promise<Result<{ readonly csrfToken: string }, McpSignInError>> {
    const found = await this.live(input.reference, input.browser);
    if (found.isErr()) return found;
    const transaction = found.unwrap();
    if (transaction.identity !== undefined) return failed('TRANSACTION_SIGNED_IN');
    const identified = await this.deps.signIn.identify({ reference: transaction.idHash, state: input.state, code: input.code });
    if (!identified.ok) return refusalOf(identified);
    if (identified.tenantId !== transaction.tenantId) return failed('TENANT_MISMATCH');
    return this.bind(transaction, identified.identity);
  }

  /**
   * Steps 2-3 through the product-users bridge («El puente funciona igual, con su propio callback»): the product returned the browser to the bridge's panel
   * callback with its token, which signs the agent in for the organization of the transaction, with the same rules as the provider sign-in (an ACTIVE agent that
   * holds the identity, no panel session; no invitation nor setup code), and the identity is bound to this transaction. Answers the CSRF token of the consent.
   */
  async bindBridgeSignIn(input: { readonly reference: string; readonly browser: string | undefined; readonly token: string }): Promise<Result<{ readonly csrfToken: string }, McpSignInError>> {
    const found = await this.live(input.reference, input.browser);
    if (found.isErr()) return found;
    const transaction = found.unwrap();
    if (transaction.identity !== undefined) return failed('TRANSACTION_SIGNED_IN');
    const identified = await this.deps.signIn.identifyBridge({ tenantId: transaction.tenantId, token: input.token });
    if (!identified.ok) return refusalOf(identified);
    return this.bind(transaction, identified.identity);
  }

  /** Binds a signed-in identity to the transaction, once, with the digest of a new CSRF token (answered in the clear only here). */
  private async bind(transaction: McpAuthorizationTransaction, identity: McpAuthorizedIdentity): Promise<Result<{ readonly csrfToken: string }, McpSignInError>> {
    const csrfToken = this.deps.secrets.random();
    const bound = await this.deps.transactions.bindIdentity(transaction.idHash, identity, this.deps.secrets.digestOf(csrfToken), this.deps.clock.now());
    if (!bound) return failed('TRANSACTION_SIGNED_IN');
    return Ok({ csrfToken });
  }

  /**
   * Steps 4-5: the agent's decision, always interactive, with the CSRF token bound to the transaction. The transaction is taken once. Approving issues a
   * single-use code (hashed, 60 s, bound to the client, the redirect URI, the challenge and the resource) once the client is still enabled and the agent still
   * active; the browser returns to the client with `code`, `state` and `iss` (RFC 9207). Denying returns it with `error=access_denied` (RFC 6749 §4.1.2.1), and so
   * does an approval that can no longer be honoured once the transaction was taken (the client disabled or the agent deactivated meanwhile): the client is told,
   * never left waiting; `refusal` carries the reason for the log. Denying before signing in cancels (no CSRF token exists yet then).
   */
  async decide(input: {
    readonly reference: string;
    readonly browser: string | undefined;
    readonly csrfToken: string | undefined;
    readonly approve: boolean;
  }): Promise<Result<{ readonly redirectTo: string; readonly refusal?: McpAuthorizationFailureReason }, McpAuthorizationFailedError>> {
    const found = await this.live(input.reference, input.browser);
    if (found.isErr()) return found;
    const now = this.deps.clock.now();
    if (found.unwrap().identity === undefined) {
      if (input.approve) return failed('TRANSACTION_AWAITING_SIGN_IN');
      const cancelled = await this.deps.transactions.cancel(found.unwrap().idHash, now);
      if (cancelled.isNone()) return failed('TRANSACTION_SIGNED_IN'); // a sign-in bound it in between: the CSRF token decides now
      return Ok({ redirectTo: deniedTo(cancelled.unwrap()) });
    }
    if (input.csrfToken === undefined) return failed('CSRF_MISMATCH');
    const consumed = await this.deps.transactions.consume(found.unwrap().idHash, this.deps.secrets.digestOf(input.csrfToken), now);
    if (consumed.isNone()) return failed('CSRF_MISMATCH');
    const transaction = consumed.unwrap();
    const identity = transaction.identity;
    if (identity === undefined) return failed('TRANSACTION_AWAITING_SIGN_IN');
    if (!input.approve) return Ok({ redirectTo: deniedTo(transaction) });
    if (!(await this.deps.clients.isEnabled(transaction.mcpClient))) return Ok({ redirectTo: deniedTo(transaction), refusal: 'CLIENT_DISABLED' });
    if ((await this.deps.agents.actorOf(transaction.tenantId, identity.agentId)).isNone()) return Ok({ redirectTo: deniedTo(transaction), refusal: 'AGENT_UNAVAILABLE' });
    const code = this.deps.secrets.random();
    await this.deps.codes.save({
      codeHash: this.deps.secrets.digestOf(code),
      clientId: transaction.clientId,
      mcpClient: transaction.mcpClient,
      redirectUri: transaction.redirectUri,
      codeChallenge: transaction.codeChallenge,
      resource: transaction.resource,
      scopes: transaction.scopes,
      identity,
      createdAt: now,
      expiresAt: after(now, MCP_AUTHORIZATION_CODE_TTL_SECONDS),
    });
    const back = new URL(transaction.redirectUri);
    back.searchParams.set('code', code);
    back.searchParams.set('state', transaction.state);
    back.searchParams.set('iss', transaction.issuer);
    return Ok({ redirectTo: back.href });
  }

  /**
   * The transaction of a reference, alive, presented by the browser that started it (its binding, compared as digests in constant time), with its organization
   * entered. A missing or wrong binding is the same refusal as an unknown transaction (its own reason only in the log): nothing tells the reference exists.
   */
  private async live(reference: string, browser: string | undefined): Promise<Result<McpAuthorizationTransaction, McpAuthorizationFailedError>> {
    const found = await this.deps.transactions.find(this.deps.secrets.digestOf(reference), this.deps.clock.now());
    if (found.isNone()) return failed('UNKNOWN_TRANSACTION');
    const { browserHash } = found.unwrap();
    if (browser === undefined || browserHash === '' || !this.deps.secrets.sameDigest(this.deps.secrets.digestOf(browser), browserHash)) return failed('BROWSER_MISMATCH');
    if (!(await this.deps.tenants.enter(found.unwrap().tenantId))) return failed('UNKNOWN_ORGANIZATION');
    return Ok(found.unwrap());
  }
}

/** RFC 6749 §4.1.2.1: back to the client with `error=access_denied`, its `state` and the issuer (RFC 9207). */
function deniedTo(transaction: McpAuthorizationTransaction): string {
  const back = new URL(transaction.redirectUri);
  back.searchParams.set('error', 'access_denied');
  back.searchParams.set('state', transaction.state);
  back.searchParams.set('iss', transaction.issuer);
  return back.href;
}

function refusalOf(refusal: AgentSignInRefusal): Result<never, McpSignInError> {
  if (refusal.kind === 'RATE_LIMITED') return Err(new RateLimitedError(refusal.retryAfterSeconds));
  return failed('SIGN_IN_REFUSED');
}
