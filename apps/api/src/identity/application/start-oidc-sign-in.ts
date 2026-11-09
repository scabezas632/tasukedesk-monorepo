import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { ProviderKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { urlUnder } from '../domain/oidc-settings.js';
import { AuthenticationFailedError, SetupCodeRefusedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { AgentInvitation, AgentInvitationStore } from './ports/agent-invitations.js';
import type { SignInAttemptStore, SignInSecrets } from './ports/oidc-sign-in.js';
import type { ProviderDiscoveryRefresher } from './provider-discovery-refresher.js';

/** How long a started sign-in waits for the browser to come back (ADR-0046 §3): the time to sign in at the provider, not more. */
export const SIGN_IN_ATTEMPT_TTL_SECONDS = 600;
/** What Tasuke asks of the provider: who the person is, the e-mail (JIT and the Slack mapping) and the name. */
export const SIGN_IN_SCOPE = 'openid email profile';

export interface StartOidcSignInCommand {
  /** The organization of the sign-in (ADR-0046 §8), already stamped on the request. */
  readonly tenantId: TenantId;
  /** The slug of one of its OIDC or Google Workspace providers. */
  readonly provider: string;
  /** Where the provider sends the browser back: one of the provider's registered redirect URIs, exactly. */
  readonly redirectUri: string;
  /**
   * F82, hosted mode: the only origin the redirect URI may have, that of the organization's own panel (`<scheme>://<slug>.<base host>[:port]`), so a provider that
   * registered another organization's callback cannot send this one's sign-in there. Left out (single mode): the provider's registration alone decides.
   */
  readonly redirectOrigin?: string;
  /** ADR-0052 §4: the setup code a person typed to claim an unclaimed installation. Never logged; only its digest is kept with the attempt. */
  readonly setupCode?: string;
  /** ADR-0069 §6: the link value of an agent invitation. Never logged; only its digest is kept with the attempt. */
  readonly invitation?: string;
  /**
   * «Probar con otra cuenta»: ask the provider to show its account chooser, so a person signed in with the wrong account can pick another. Only a
   * yes or no: the value sent is always `prompt=select_account` (OpenID Connect Core §3.1.2.1), never one a caller chose. Left out or false, no prompt is added.
   */
  readonly selectAccount?: boolean;
  /** ADR-0102 §4.4: the agent of the session linking another identity (`StartOwnIdentityLink` only, after its policy). Never with a setup code or an invitation. */
  readonly linkAgentId?: string;
  /**
   * ADR-0103 §2 step 2, purpose `MCP_AUTHORIZATION`: the opaque reference of the MCP authorization this sign-in is for. Its return binds the identity to that authorization and
   * opens no panel session. Never together with a setup code or an invitation (the generic 401): those flows only exist for the panel.
   */
  readonly mcpAuthorization?: string;
}

/** The provider kinds whose authorization endpoint takes `prompt=select_account`: standard OpenID Connect and both Google kinds. A bridge never starts here. */
const ACCOUNT_CHOOSER_KINDS: ReadonlySet<ProviderKind> = new Set([ProviderKind.OIDC, ProviderKind.GOOGLE_WORKSPACE, ProviderKind.GOOGLE]);

export interface StartedOidcSignIn {
  /** Where the BFF sends the browser. Carries `state`, `nonce` and the PKCE challenge; never a secret. */
  readonly authorizationUrl: string;
  readonly expiresAt: Date;
}

export type StartOidcSignInError = AuthenticationFailedError | SetupCodeRefusedError | TokenExchangeDisabledError | SecretSealingNotConfiguredError | ConcurrencyError;

/** What the context of a sealed PKCE verifier is: the attempt it belongs to (its state digest). */
/** Why an invitation was refused (ADR-0069 §9): for the log only, the caller gets the generic 401. */
export type InvitationRefusal = 'UNKNOWN_OR_EXPIRED' | 'PROVIDER_MISMATCH' | 'AGENT_INACTIVE';

export const verifierContextOf = (stateHash: string): string => `sign-in-attempt:${stateHash}:code-verifier`;

/**
 * Starts a sign-in through an OIDC provider of the organization (ADR-0046 §3): the API is the confidential client, the BFF only sends the browser where this answers. A fresh
 * `state`, `nonce` and PKCE verifier (S256, also for a confidential client: RFC 9700) are bound to a single-use attempt kept for `SIGN_IN_ATTEMPT_TTL_SECONDS`; the redirect URI
 * must be one the provider registered, exactly. An unknown, disabled or non-OIDC provider and a redirect URI it did not register get the generic 401 of every failed sign-in
 * (the reason only in the log), so the route tells nobody which organizations or providers exist. ADR-0069 §6: an agent invitation, in either mode, is
 * checked here and its digest kept with the attempt; one that is not valid is that same 401. Nothing is audited: nobody signed in yet.
 */
export class StartOidcSignIn {
  constructor(
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlug'>,
    private readonly attempts: SignInAttemptStore,
    private readonly secrets: SignInSecrets,
    private readonly sealer: SecretSealer,
    private readonly clock: Clock,
    /** Without a signing key no session can be opened at the end: the flow does not exist here (404, as for the exchange). */
    private readonly sessionsEnabled: boolean,
    /** F41: the provider's discovery metadata is read again first when it is a day old. */
    private readonly discovery: Pick<ProviderDiscoveryRefresher, 'refreshIfStale'>,
    /** ADR-0069 §6: the agent invitations of the organization and their agents, read in both modes. */
    private readonly invitations: Pick<AgentInvitationStore, 'findValid'>,
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly logger: AppLogger,
    /** ADR-0052 §4: the setup codes of unclaimed installations. Left out (hosted mode), a sign-in that brings a code is refused. */
    private readonly setupCodes?: { validHashOf(typed: string, tenantId: TenantId): Promise<string | undefined> },
  ) {}

  async execute(command: StartOidcSignInCommand): Promise<Result<StartedOidcSignIn, StartOidcSignInError>> {
    if (!this.sessionsEnabled) return Err(new TokenExchangeDisabledError());
    // An attempt has one purpose: a panel sign-in, the link of an identity (ADR-0102 §4.4) or an MCP authorization (ADR-0103 §2), never two.
    if (command.mcpAuthorization !== undefined && (command.setupCode !== undefined || command.invitation !== undefined || command.linkAgentId !== undefined)) return Err(new AuthenticationFailedError('SIGN_IN_PURPOSE_MISMATCH'));
    const found = await this.providers.findBySlug(command.provider);
    const usable = found.isSome() && found.unwrap().isUsable() && found.unwrap().oidc() !== undefined ? found.unwrap() : undefined;
    if (usable === undefined) return Err(new AuthenticationFailedError('UNKNOWN_PROVIDER'));
    const provider = await this.discovery.refreshIfStale(usable, command.tenantId);
    const settings = provider.oidc();
    if (settings === undefined) return Err(new AuthenticationFailedError('UNKNOWN_PROVIDER'));
    // The provider's URL rule (ADR-0046 §9): https on a public name for an organization's, also loopback http for the installation's (F38: a panel on this machine).
    const redirectUri = urlUnder(command.redirectUri, provider.urlRule());
    if (redirectUri === undefined || !settings.redirectUris.includes(redirectUri)) return Err(new AuthenticationFailedError('REDIRECT_URI_NOT_ALLOWED', provider.slug));
    if (command.redirectOrigin !== undefined && new URL(redirectUri).origin !== command.redirectOrigin) return Err(new AuthenticationFailedError('REDIRECT_URI_NOT_ALLOWED', provider.slug));
    const setupCodeHash = command.setupCode === undefined ? undefined : await this.setupCodes?.validHashOf(command.setupCode, command.tenantId);
    if (command.setupCode !== undefined && setupCodeHash === undefined) return Err(new SetupCodeRefusedError());
    let invitationHash: string | undefined;
    if (command.invitation !== undefined) {
      const checked = await this.validInvitationHashOf(command.invitation, provider);
      if (checked.isErr()) return checked;
      invitationHash = checked.unwrap();
    }
    const [state, nonce, verifier] = [this.secrets.random(), this.secrets.random(), this.secrets.random()];
    const stateHash = this.secrets.digestOf(state);
    const sealed = await this.sealer.seal(verifier, verifierContextOf(stateHash));
    if (sealed.isErr()) return sealed;
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + SIGN_IN_ATTEMPT_TTL_SECONDS * 1000);
    // F47: an attempt that was not kept could never be completed: no authorization URL then.
    const saved = await this.attempts.save({ stateHash, tenantId: command.tenantId, providerId: provider.id, redirectUri, nonceHash: this.secrets.digestOf(nonce), codeVerifier: sealed.unwrap(), createdAt: now, expiresAt, ...(setupCodeHash === undefined ? {} : { setupCodeHash }), ...(invitationHash === undefined ? {} : { invitationHash }), ...(command.linkAgentId === undefined ? {} : { linkAgentId: command.linkAgentId }), ...(command.mcpAuthorization === undefined ? {} : { mcpAuthorization: command.mcpAuthorization }) });
    if (saved.isErr()) return saved;
    const url = new URL(settings.authorizationEndpoint);
    const params: Record<string, string> = {
      response_type: 'code',
      client_id: settings.clientId,
      redirect_uri: redirectUri,
      scope: SIGN_IN_SCOPE,
      state,
      nonce,
      code_challenge: this.secrets.challengeOf(verifier),
      code_challenge_method: 'S256',
    };
    // Google: a hint for the account chooser only (the `hd` of the ID token is what is checked). One domain names it; several ask for any Workspace account.
    if (settings.kind === ProviderKind.GOOGLE_WORKSPACE) params['hd'] = settings.allowedDomains.length === 1 ? (settings.allowedDomains[0] ?? '*') : '*';
    if (command.selectAccount === true && ACCOUNT_CHOOSER_KINDS.has(settings.kind)) params['prompt'] = 'select_account';
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return Ok({ authorizationUrl: url.href, expiresAt });
  }

  /**
   * ADR-0069 §6: the digest of an invitation that is live, bound to this provider and of an agent still active. Not burned here: the return redeems it. A refusal is the
   * generic 401, its outcome logged with the provider's slug only, never the value, its digest or the agent.
   */
  private async validInvitationHashOf(value: string, provider: AgentIdentityProvider): Promise<Result<string, AuthenticationFailedError>> {
    const digest = this.secrets.digestOf(value);
    const found = await this.invitations.findValid(digest, this.clock.now());
    const refusal = await this.refusalOf(found.isSome() ? found.unwrap() : undefined, provider);
    if (refusal === undefined) return Ok(digest);
    this.logger.warn('agent_invitation_refused', { provider: provider.slug, outcome: refusal });
    return Err(new AuthenticationFailedError('INVITATION_INVALID', provider.slug));
  }

  private async refusalOf(invitation: AgentInvitation | undefined, provider: AgentIdentityProvider): Promise<InvitationRefusal | undefined> {
    if (invitation === undefined) return 'UNKNOWN_OR_EXPIRED';
    if (invitation.providerId !== provider.id) return 'PROVIDER_MISMATCH';
    const agent = await this.agents.findById(invitation.agentId);
    return agent.isSome() && agent.unwrap().toSnapshot().active ? undefined : 'AGENT_INACTIVE';
  }
}
