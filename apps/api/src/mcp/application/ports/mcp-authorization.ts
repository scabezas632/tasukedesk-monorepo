import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpOAuthClientId, McpScope } from '../../domain/mcp-oauth-clients.js';

/**
 * The organization of a request to the authorization server (ADR-0103 §9), resolved from its host and built from the configuration, never by copying the
 * `Host` header: its origin is the issuer, and `<origin>/v1/mcp` the resource and the audience of its tokens.
 */
export interface McpOrganization {
  readonly tenantId: TenantId;
  readonly origin: string;
}

/** Resolves (and enters) the organization a host names: hosted mode, the slug of the subdomain (the `organizations-by-slug.ts` rule); single mode, the default one. */
export interface McpOrganizations {
  ofHost(host: string | undefined): Promise<Option<McpOrganization>>;
}

export const mcpResourceOf = (origin: string): string => `${origin}/v1/mcp`;

/** The identity a sign-in bound to an authorization (ADR-0103 §2 steps 2-3): an ACTIVE agent and the provider and subject it signed in with. */
export interface McpAuthorizedIdentity {
  readonly agentId: string;
  /** The provider's slug. */
  readonly provider: string;
  /** Opaque, possibly personal: never in a log or an event. */
  readonly subject: string;
}

/**
 * An authorization in progress (ADR-0103 §2 step 1, the proposed transaction), kept in the directory database: the panel's calls name no organization, the
 * transaction does. Keyed by the SHA-256 of its reference (the reference itself, which travels in the browser's URL, is never stored); the CSRF token of the
 * consent (§2 step 4) only as a digest too. The client's `state` is kept as sent: the client chose it and gets it back.
 */
export interface McpAuthorizationTransaction {
  readonly idHash: string;
  readonly tenantId: TenantId;
  readonly clientId: string;
  readonly mcpClient: McpOAuthClientId;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly state: string;
  readonly scopes: readonly McpScope[];
  readonly resource: string;
  readonly issuer: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  /**
   * The SHA-256 of the browser binding: the random value `/v1/oauth/authorize` set as a cookie on the browser that started the authorization. Every later step
   * must present it, so the reference alone (a URL seen in a log, the history or a screenshot) cannot be taken over by another browser.
   */
  readonly browserHash: string;
  /** Set once a sign-in bound its identity: the transaction then waits for the consent. */
  readonly identity?: McpAuthorizedIdentity;
  readonly csrfHash?: string;
}

/**
 * The transactions in progress. `bindIdentity` binds once (only while no identity is bound and the transaction is alive); `consume` takes the transaction
 * once, with its CSRF digest, so of two decisions exactly one wins. A store that cannot answer throws.
 */
export interface McpAuthorizationTransactionStore {
  save(transaction: McpAuthorizationTransaction): Promise<void>;
  find(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>>;
  bindIdentity(idHash: string, identity: McpAuthorizedIdentity, csrfHash: string, now: Date): Promise<boolean>;
  consume(idHash: string, csrfHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>>;
  /** Takes a live transaction that no sign-in bound yet (a cancel before signing in), once: of a cancel and a binding exactly one wins. */
  cancel(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>>;
}

/** An authorization code as it is kept (ADR-0103 §4): its SHA-256, single use, at most 60 s, bound to the client, the redirect URI, the challenge and the resource. */
export interface McpAuthorizationCode {
  readonly codeHash: string;
  readonly clientId: string;
  readonly mcpClient: McpOAuthClientId;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly scopes: readonly McpScope[];
  readonly identity: McpAuthorizedIdentity;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** What presenting a code found: the live code (now spent), a code presented before (with the grant it issued, if any), or nothing. */
export type McpCodeRedemption =
  | { readonly kind: 'REDEEMED'; readonly code: McpAuthorizationCode }
  | { readonly kind: 'ALREADY_USED'; readonly grantId: string | null }
  | { readonly kind: 'UNKNOWN' };

/**
 * The codes of the organization of the context. `redeem` spends a live code atomically: of two presentations, one gets it and the other sees it used (and that
 * second presentation is recorded on the code).
 */
export interface McpAuthorizationCodeStore {
  save(code: McpAuthorizationCode): Promise<void>;
  /** The live, unused code, without spending it: who it was issued to, for the rate limit that must answer before the code is spent (ADR-0103 §8). */
  peek(codeHash: string, now: Date): Promise<Option<McpAuthorizationCode>>;
  redeem(codeHash: string, now: Date): Promise<McpCodeRedemption>;
  /**
   * Records the grant a code issued, so a later presentation can revoke it, and answers whether the code was presented again while the grant was being issued
   * (that presentation found no grant to revoke yet, so the caller revokes it). Both are single-document writes: of the two, one always sees the other.
   */
  issued(codeHash: string, grantId: string): Promise<{ readonly presentedAgain: boolean }>;
}

/** The random references and secrets of the flow, and how they are kept (SHA-256, hex). */
export interface McpOAuthSecrets {
  /** At least 256 random bits, base64url. */
  random(): string;
  digestOf(value: string): string;
  /** Whether two digests are equal, in constant time. */
  sameDigest(a: string, b: string): boolean;
}

/** Enters the organization a transaction belongs to (the panel's calls name none): `false` when the global directory no longer holds it ACTIVE. */
export interface McpTenantEntry {
  enter(tenantId: TenantId): Promise<boolean>;
}

/** Whether the organization in context enables a client of `mcpClients` now (ADR-0103 §6). */
export interface McpClientEnablement {
  isEnabled(client: McpOAuthClientId): Promise<boolean>;
}

/** Why a sign-in through the agent's identity provider could not be started or bound: only a rate limit is told apart (429); everything else is the generic failure. */
export type AgentSignInRefusal = { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number } | { readonly kind: 'REFUSED'; readonly reason: string };

/**
 * The organization's identity providers, for a sign-in whose purpose is an MCP authorization (ADR-0103 §2 step 2, `MCP_AUTHORIZATION`): the identity context
 * starts it as any panel sign-in, and its return binds the verified identity to the transaction instead of opening a panel session.
 */
export interface AgentSignIn {
  start(input: {
    readonly tenantId: TenantId;
    readonly reference: string;
    readonly provider: string;
    readonly redirectUri: string;
    readonly redirectOrigin?: string;
    readonly selectAccount?: boolean;
  }): Promise<{ readonly ok: true; readonly authorizationUrl: string; readonly expiresAt: Date } | ({ readonly ok: false } & AgentSignInRefusal)>;
  identify(input: { readonly reference: string; readonly state: string; readonly code: string }): Promise<
    { readonly ok: true; readonly tenantId: TenantId; readonly identity: McpAuthorizedIdentity } | ({ readonly ok: false } & AgentSignInRefusal)
  >;
  /**
   * ADR-0103 §2 step 2 for the product-users bridge: the product sent the browser to the panel's own callback with its token, which signs the agent in for the
   * organization of the transaction (an ACTIVE agent that holds the identity, no panel session). The token is spent.
   */
  identifyBridge(input: { readonly tenantId: TenantId; readonly token: string }): Promise<{ readonly ok: true; readonly identity: McpAuthorizedIdentity } | ({ readonly ok: false } & AgentSignInRefusal)>;
}

/** What the consent shows of who and where (ADR-0103 §7): the agent's display name and the organization's name. Never an e-mail. */
export interface McpConsentDirectory {
  agentDisplayName(agentId: string): Promise<string | undefined>;
  organizationName(tenantId: TenantId): Promise<string | undefined>;
}
