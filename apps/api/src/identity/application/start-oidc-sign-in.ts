import type { Clock } from '../../shared/kernel/clock.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { ProviderKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { urlUnder } from '../domain/oidc-settings.js';
import { AuthenticationFailedError, SetupCodeRefusedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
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
}

export interface StartedOidcSignIn {
  /** Where the BFF sends the browser. Carries `state`, `nonce` and the PKCE challenge; never a secret. */
  readonly authorizationUrl: string;
  readonly expiresAt: Date;
}

export type StartOidcSignInError = AuthenticationFailedError | SetupCodeRefusedError | TokenExchangeDisabledError | SecretSealingNotConfiguredError | ConcurrencyError;

/** What the context of a sealed PKCE verifier is: the attempt it belongs to (its state digest). */
export const verifierContextOf = (stateHash: string): string => `sign-in-attempt:${stateHash}:code-verifier`;

/**
 * Starts a sign-in through an OIDC provider of the organization (ADR-0046 §3): the API is the confidential client, the BFF only sends the browser where this answers. A fresh
 * `state`, `nonce` and PKCE verifier (S256, also for a confidential client: RFC 9700) are bound to a single-use attempt kept for `SIGN_IN_ATTEMPT_TTL_SECONDS`; the redirect URI
 * must be one the provider registered, exactly. An unknown, disabled or non-OIDC provider and a redirect URI it did not register get the generic 401 of every failed sign-in
 * (the reason only in the log), so the route tells nobody which organizations or providers exist. Nothing is audited: nobody signed in yet.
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
    /** ADR-0052 §4: the setup codes of unclaimed installations. Left out (hosted mode), a sign-in that brings a code is refused. */
    private readonly setupCodes?: { validHashOf(typed: string, tenantId: TenantId): Promise<string | undefined> },
  ) {}

  async execute(command: StartOidcSignInCommand): Promise<Result<StartedOidcSignIn, StartOidcSignInError>> {
    if (!this.sessionsEnabled) return Err(new TokenExchangeDisabledError());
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
    const [state, nonce, verifier] = [this.secrets.random(), this.secrets.random(), this.secrets.random()];
    const stateHash = this.secrets.digestOf(state);
    const sealed = await this.sealer.seal(verifier, verifierContextOf(stateHash));
    if (sealed.isErr()) return sealed;
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + SIGN_IN_ATTEMPT_TTL_SECONDS * 1000);
    // F47: an attempt that was not kept could never be completed: no authorization URL then.
    const saved = await this.attempts.save({ stateHash, tenantId: command.tenantId, providerId: provider.id, redirectUri, nonceHash: this.secrets.digestOf(nonce), codeVerifier: sealed.unwrap(), createdAt: now, expiresAt, ...(setupCodeHash === undefined ? {} : { setupCodeHash }) });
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
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return Ok({ authorizationUrl: url.href, expiresAt });
  }
}
