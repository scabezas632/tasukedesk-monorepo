import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { Result } from '../../shared/kernel/result.js';
import { isGoogleKind, managesDisplayName, ProviderKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProvider, OidcSettings } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { AuthenticationFailedError, RateLimitedError } from '../domain/identity.errors.js';
import { IdentityLinkedToAnotherAgentError, IdentityProviderUnavailableError, SignInMustRestartError } from '../domain/identity.errors.js';
import type { AuthenticationFailureReason, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import { GOOGLE_ISSUER_ALIASES } from '../domain/oidc-settings.js';
import type { AdmittedAgent, SignInProfile } from './admit-agent-identity.js';
import { identityBudgetKey } from './identity-budget.js';
import { offersProviderPicture } from '../domain/agent-avatar.js';
import type { AgentSessionOpener, OpenedAgentSession } from './agent-session-opener.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { IdTokenClaims, IdTokenVerifier, OidcTokenClient, SignInAttempt, SignInAttemptStore, SignInSecrets, SignInTenant } from './ports/oidc-sign-in.js';
import { verifierContextOf } from './start-oidc-sign-in.js';
import type { ProviderDiscoveryRefresher } from './provider-discovery-refresher.js';

export interface CompleteOidcSignInCommand {
  /** As the provider sent it back. Never logged. */
  readonly state: string;
  /** The authorization code. Never logged: it is single use, and the provider checks it was issued for this client, redirect URI and PKCE challenge. */
  readonly code: string;
}

export type CompleteOidcSignInError = AuthenticationFailedError | IdentityLinkedToAnotherAgentError | SignInMustRestartError | RateLimitedError | TokenExchangeDisabledError | ConcurrencyError;

/** Why no agent was admitted, by how the sign-in started. */
const refusalOf = (attempt: SignInAttempt): AuthenticationFailureReason => {
  // Same order as the admission chain (`invitingAgentOf` wraps `claimingAgentOf`); the start refuses both at once (422), so they never coexist.
  if (attempt.invitationHash !== undefined) return 'INVITATION_REDEEM_REFUSED';
  return attempt.setupCodeHash === undefined ? 'AGENT_UNAVAILABLE' : 'SETUP_CLAIM_REFUSED';
};

const refused = (reason: ConstructorParameters<typeof AuthenticationFailedError>[0], provider?: string): Result<never, AuthenticationFailedError> => Err(new AuthenticationFailedError(reason, provider));

/**
 * The identity of the person, once verified, and the agent that holds it, if any: what JIT provisioning (ADR-0046 §13) decides on when no agent does. `null` means no agent
 * holds the identity and none was created; the sign-in is refused like any unknown identity.
 */
export type AgentOfIdentity = (identity: SignInIdentity) => Promise<AdmittedAgent | null>;

/**
 * What `CompleteOidcSignIn` asks once the identity is verified: an `AgentOfIdentity`, or the redeem of an invitation (ADR-0069 §7), which refuses an identity of another agent
 * with its own error so the panel can tell the person (no other way in answers it).
 */
export type SignInAdmission = (identity: SignInIdentity) => Promise<AdmittedAgent | IdentityLinkedToAnotherAgentError | null>;

/** The verified identity of a sign-in and how it started. */
export interface SignInIdentity {
  readonly provider: AgentIdentityProvider;
  readonly settings: OidcSettings;
  readonly claims: IdTokenClaims;
  readonly tenantId: TenantId;
  /** ADR-0052 §4: the digest of the setup code the sign-in started with (it claims the installation), when it did. */
  readonly setupCodeHash?: string;
  /** ADR-0069 §6: the digest of the agent invitation the sign-in started with (it is redeemed), when it did. */
  readonly invitationHash?: string;
}

/**
 * ADR-0102 §3.2, §3.3, §2.7: what the sign-in tells of the person, only from a provider the organization trusts with it. A personal Google account (`GOOGLE`)
 * tells nothing: its name never replaces the one given at the start, and its picture is never offered.
 */
function profileOf(settings: OidcSettings, claims: IdTokenClaims): { profile?: SignInProfile } {
  const name = managesDisplayName(settings.kind) ? claims.name : undefined;
  const pictureUrl = offersProviderPicture(settings.kind) ? claims.picture : undefined;
  if (name === undefined && pictureUrl === undefined) return {};
  return { profile: { ...(name === undefined ? {} : { name }), ...(pictureUrl === undefined ? {} : { pictureUrl }) } };
}

/** No JIT: the ACTIVE agent of the organization that holds the identity, or nobody. A deactivated agent is nobody: it is never revived by a sign-in. */
export function linkedAgentOf(agents: AgentByIdentityQuery): AgentOfIdentity {
  return async ({ provider, claims }) => {
    const access = await agents.findActive(provider.slug, claims.subject);
    if (access.isNone()) return null;
    return { ...access.unwrap(), provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() }; // nothing to give back: the code is spent at the provider
  };
}

/**
 * Finishes a sign-in through an OIDC provider (ADR-0046 §3) and opens the usual panel session (ADR-0040). The browser came back with `state` and `code`:
 * 1. The attempt of `state` is consumed (once, atomically; an unknown, used or expired state is the generic 401) and its organization entered: the return names none.
 * 2. The provider must still be usable, and the redirect URI still registered.
 * 3. The code is redeemed at the token endpoint with the PKCE verifier and the provider's client authentication.
 * 4. The ID token is verified (signature with the provider's keys, issuer, audience = client id, `azp`, expiry, issued after the attempt started) and must carry the attempt's nonce.
 * 5. Google Workspace: its `hd` must be one of the provider's domains.
 * 6. The verified identity spends its budget (organization, provider, subject: the exchange's), and an ACTIVE agent of the organization must hold it (or JIT creates one, or
 *    an invitation the sign-in started with links it, ADR-0069).
 * Every refusal is the generic 401 with a reason for the log, except an invitation redeemed with an identity of another agent (409 `IDENTITY_LINKED_TO_ANOTHER_AGENT`); a provider that cannot answer is a 503 `SIGN_IN_RESTART_REQUIRED` (F48: the attempt is spent, so the sign-in
 * must be started again; the same return is then the 401). The code is single use at the provider and the attempt here, so the ID token
 * needs no `jti` (§5).
 */
export class CompleteOidcSignIn implements CodeFlowVerification {
  constructor(
    private readonly attempts: SignInAttemptStore,
    private readonly tenant: SignInTenant,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findById'>,
    readonly secrets: SignInSecrets,
    readonly sealer: SecretSealer,
    readonly tokenClient: OidcTokenClient,
    readonly idTokens: IdTokenVerifier,
    /** Per verified identity; the return of a link (ADR-0102 §4.4) spends the same budget. */
    readonly identityLimiter: RateLimiter,
    private readonly agentOf: SignInAdmission,
    private readonly opener: AgentSessionOpener,
    private readonly clock: Clock,
    /** F41: a failure of the provider's token endpoint or key set has its discovery document read again (bounded), for the next sign-in. */
    readonly discovery: Pick<ProviderDiscoveryRefresher, 'refreshAfterFailure'>,
  ) {}

  async execute(command: CompleteOidcSignInCommand): Promise<Result<OpenedAgentSession, CompleteOidcSignInError>> {
    const consumed = await this.attempts.consume(this.secrets.digestOf(command.state), this.clock.now());
    if (consumed.isNone()) return refused('UNKNOWN_SIGN_IN_ATTEMPT');
    const attempt = consumed.unwrap();
    if (attempt.linkAgentId !== undefined) return refused('UNKNOWN_SIGN_IN_ATTEMPT'); // ADR-0102 §4.4: a link signs nobody in
    if (!(await this.tenant.enter(attempt.tenantId))) return refused('UNKNOWN_TENANT');
    const found = await this.providers.findById(attempt.providerId);
    const provider = found.isSome() && found.unwrap().isUsable() ? found.unwrap() : undefined;
    const settings = provider?.oidc();
    if (provider === undefined || settings === undefined) return refused('PROVIDER_DISABLED');
    if (!settings.redirectUris.includes(attempt.redirectUri)) return refused('REDIRECT_URI_NOT_ALLOWED', provider.slug);
    const verified = await verifiedCodeFlowIdentity(this, attempt, provider, settings, command.code);
    if (verified.isErr()) return verified;
    const claims = verified.unwrap();
    const budget = await this.identityLimiter.consume(identityBudgetKey({ tenantId: attempt.tenantId, provider: provider.slug, subject: claims.subject }));
    if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
    const admitted = await this.agentOf({
      provider, settings, claims, tenantId: attempt.tenantId,
      ...(attempt.setupCodeHash === undefined ? {} : { setupCodeHash: attempt.setupCodeHash }),
      ...(attempt.invitationHash === undefined ? {} : { invitationHash: attempt.invitationHash }),
    });
    if (admitted instanceof IdentityLinkedToAnotherAgentError) return Err(admitted);
    // ADR-0052, ADR-0069: a sign-in that started with a setup code or an invitation was a claim or a redeem; its refusal is logged as such (the use case logged why).
    if (admitted === null) return refused(refusalOf(attempt), provider.slug);
    return this.opener.open({ ...admitted, ...profileOf(settings, claims) }, attempt.tenantId);
  }
}

/** What verifying the return of a code flow needs: the sign-in's and the link's (ADR-0102 §4.4) alike. */
export interface CodeFlowVerification {
  readonly secrets: SignInSecrets;
  readonly sealer: SecretSealer;
  readonly tokenClient: OidcTokenClient;
  readonly idTokens: IdTokenVerifier;
  readonly discovery: Pick<ProviderDiscoveryRefresher, 'refreshAfterFailure'>;
}

/**
 * Steps 3 to 5 of the sign-in, shared with the link of an identity: the code is redeemed with the attempt's PKCE verifier, the ID token verified (signature, issuer,
 * audience, expiry, issued after the attempt started) and its nonce compared; a Google Workspace account must be of one of the provider's domains. A failure of the
 * provider's endpoints or keys has its discovery read again; an outage is `SignInMustRestartError` (F48: the attempt is spent).
 */
export async function verifiedCodeFlowIdentity(
  deps: CodeFlowVerification,
  attempt: SignInAttempt,
  provider: AgentIdentityProvider,
  settings: OidcSettings,
  code: string,
): Promise<Result<IdTokenClaims, AuthenticationFailedError | SignInMustRestartError>> {
  const verified = await redeemAndVerify(deps, attempt, provider, settings, code);
  if (verified.isOk()) return verified;
  const error = verified.unwrapErr();
  // The endpoints or the keys may have moved: the next attempt starts from the document read again. A refusal of the person or of the token says nothing of that.
  if (error instanceof IdentityProviderUnavailableError || error.reason === 'UNKNOWN_KEY') await deps.discovery.refreshAfterFailure(provider, attempt.tenantId);
  if (error instanceof IdentityProviderUnavailableError) return Err(new SignInMustRestartError(error.provider, error.reason));
  return Err(error);
}

async function redeemAndVerify(deps: CodeFlowVerification, attempt: SignInAttempt, provider: AgentIdentityProvider, settings: OidcSettings, code: string): Promise<Result<IdTokenClaims, AuthenticationFailedError | IdentityProviderUnavailableError>> {
  const codeVerifier = await deps.sealer.unseal(attempt.codeVerifier, verifierContextOf(attempt.stateHash));
  const urlRule = provider.endpointRule(); // F53: the issuer's endpoints, never the relaxed rule of a remote document
  const redeemed = await deps.tokenClient.redeem({ provider: settings, tenantId: attempt.tenantId, slug: provider.slug, code, redirectUri: attempt.redirectUri, codeVerifier, urlRule });
  if (redeemed.isErr()) return redeemed;
  const google = isGoogleKind(settings.kind); // both Google kinds: Google's issuer in either spelling (F52)
  const workspace = settings.kind === ProviderKind.GOOGLE_WORKSPACE;
  const verified = await deps.idTokens.verify(redeemed.unwrap().idToken, {
    slug: provider.slug,
    issuers: google ? GOOGLE_ISSUER_ALIASES : [settings.issuer],
    clientId: settings.clientId,
    jwksUri: settings.jwksUri,
    issuedNotBefore: attempt.createdAt,
    urlRule,
  });
  if (verified.isErr()) return verified;
  const claims = verified.unwrap();
  if (claims.nonce === undefined || deps.secrets.digestOf(claims.nonce) !== attempt.nonceHash) return refused('NONCE_MISMATCH', provider.slug);
  if (workspace && (claims.hostedDomain === undefined || !settings.allowedDomains.includes(claims.hostedDomain.toLowerCase()))) return refused('DOMAIN_NOT_ALLOWED', provider.slug);
  return verified;
}
