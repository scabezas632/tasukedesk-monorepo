import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { TENANT_RESOLVER } from '../shared/infrastructure/directory/directory.tokens.js';
import type { GuardedFetch } from '../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import type { TenantResolver } from '../shared/infrastructure/tenancy/tenant-resolver.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AgentSessionOpener } from './application/agent-session-opener.js';
import { SyncAgentDisplayName } from './application/sync-agent-display-name.js';
import { CompleteOidcSignIn } from './application/complete-oidc-sign-in.js';
import { jitAgentOf } from './application/provision-agent-just-in-time.js';
import { ClaimInstallation, claimingAgentOf } from './application/installation-setup.js';
import { invitingAgentOf, RedeemAgentInvitation } from './application/agent-invitation-redemption.js';
import type { SetupCodeCheck } from './application/installation-setup.js';
import type { AgentRepository } from './domain/agent.repository.js';
import type { AgentInvitationStore } from './application/ports/agent-invitations.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { AgentByIdentityQuery } from './application/ports/agent-by-identity.query.js';
import type { AgentSignIns } from './application/ports/agent-sign-ins.js';
import type { AgentTokenIssuer } from './application/ports/agent-tokens.js';
import type { IdTokenVerifier, OidcTokenClient, SignInAttemptStore, SignInSecrets, SignInTenant } from './application/ports/oidc-sign-in.js';
import type { SessionTokens } from './application/ports/session-tokens.js';
import { StartOidcSignIn } from './application/start-oidc-sign-in.js';
import { ProviderDiscoveryRefresher } from './application/provider-discovery-refresher.js';
import type { ProviderDiscovery } from './application/ports/provider-discovery.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { AgentProfilePolicy } from './application/agent-profile.policy.js';
import { LinkOwnIdentity } from './application/link-own-identity.js';
import { CompleteOwnIdentityLink, StartOwnIdentityLink } from './application/own-identity-link.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import type { AgentSessionRepository } from './domain/agent-session.repository.js';
import {
  AGENT_BY_IDENTITY_QUERY,
  AGENT_IDENTITY_PROVIDER_REPOSITORY,
  AGENT_INVITATION_STORE,
  AGENT_REPOSITORY,
  AGENT_SESSION_REPOSITORY,
  AGENT_SIGN_INS,
  AGENT_TOKENS,
  EXCHANGE_IDENTITY_RATE_LIMITER,
  ID_TOKEN_VERIFIER,
  OIDC_FETCH,
  OIDC_INSTALLATION_FETCH,
  OIDC_TOKEN_CLIENT,
  PROVIDER_DISCOVERY,
  SESSION_TOKENS,
  SIGN_IN_ATTEMPT_MODEL,
  SIGN_IN_ATTEMPT_STORE,
  SIGN_IN_SECRETS,
  SIGN_IN_TENANT,
  SETUP_CODE_CHECK,
} from './identity.tokens.js';
import { agentSessionConfig } from './infrastructure/config/agent-session.config.js';
import { CryptoSignInSecrets } from './infrastructure/crypto-sign-in-secrets.js';
import { GuardedOidcTokenClient } from './infrastructure/oidc/guarded-oidc-token-client.js';
import { joseClientAssertionSigner } from './infrastructure/oidc/jose-client-assertion.js';
import { JoseIdTokenVerifier } from './infrastructure/oidc/jose-id-token-verifier.js';
import { MongoSignInAttemptStore } from './infrastructure/persistence/mongo-sign-in-attempt.store.js';
import { SignInAttemptSchema } from './infrastructure/persistence/sign-in-attempt.schema.js';
import type { SignInAttemptDoc } from './infrastructure/persistence/sign-in-attempt.schema.js';

/** The authorization code sign-in through an organization's OIDC provider (ADR-0046 §3), kept out of the identity module to keep it readable. */
export const OIDC_SIGN_IN_PROVIDERS: readonly Provider[] = [
  // The attempts live in the directory database: the return of the browser names no organization, the attempt does (ADR-0030 §3).
  { provide: SIGN_IN_ATTEMPT_MODEL, useFactory: (directory: Connection) => directory.model<SignInAttemptDoc>('SignInAttempt', SignInAttemptSchema), inject: [DIRECTORY_CONNECTION] },
  { provide: SIGN_IN_ATTEMPT_STORE, useFactory: (model: Model<SignInAttemptDoc>) => new MongoSignInAttemptStore(model), inject: [SIGN_IN_ATTEMPT_MODEL] },
  { provide: SIGN_IN_SECRETS, useFactory: () => new CryptoSignInSecrets() },
  {
    provide: SIGN_IN_TENANT,
    useFactory: (resolver: TenantResolver): SignInTenant => ({ enter: async (tenantId) => (await resolver.stampFromSignInAttempt(tenantId)).isSome() }),
    inject: [TENANT_RESOLVER],
  },
  {
    provide: OIDC_TOKEN_CLIENT,
    useFactory: (strict: GuardedFetch, installation: GuardedFetch, sealer: SecretSealer, clock: Clock) =>
      new GuardedOidcTokenClient({ STRICT: strict, INSTALLATION: installation }, sealer, joseClientAssertionSigner(sealer, clock)),
    inject: [OIDC_FETCH, OIDC_INSTALLATION_FETCH, SECRET_SEALER, CLOCK],
  },
  {
    provide: ID_TOKEN_VERIFIER,
    useFactory: (clock: Clock, strict: GuardedFetch, installation: GuardedFetch) => new JoseIdTokenVerifier(clock, { STRICT: strict, INSTALLATION: installation }),
    inject: [CLOCK, OIDC_FETCH, OIDC_INSTALLATION_FETCH],
  },
  {
    provide: AgentSessionOpener,
    useFactory: (
      tokens: AgentTokenIssuer | undefined,
      sessions: AgentSessionRepository,
      secrets: SessionTokens,
      contexts: DomainContextFactory,
      config: ConfigType<typeof agentSessionConfig>,
      agents: AgentRepository,
      unitOfWork: UnitOfWork,
      signIns: AgentSignIns,
    ) =>
      new AgentSessionOpener(tokens, sessions, secrets, contexts, config.policy, new SyncAgentDisplayName(agents, unitOfWork, contexts, new NestAppLogger('SyncAgentDisplayName')), {
        // ADR-0102 §4.2: every door that opens a session (the bridge, the code flow, an invitation, a setup claim) notes the sign-in of its identity here.
        signIns,
        logger: new NestAppLogger('AgentSignIns'),
      }),
    inject: [AGENT_TOKENS, AGENT_SESSION_REPOSITORY, SESSION_TOKENS, DOMAIN_CONTEXT_FACTORY, agentSessionConfig.KEY, AGENT_REPOSITORY, UNIT_OF_WORK, AGENT_SIGN_INS],
  },
  // F41: one refresher for both doors, so its single flight and its interval hold across them (per process).
  {
    provide: ProviderDiscoveryRefresher,
    useFactory: (providers: AgentIdentityProviderRepository, discovery: ProviderDiscovery, unitOfWork: UnitOfWork, contexts: DomainContextFactory, clock: Clock) =>
      new ProviderDiscoveryRefresher(providers, discovery, unitOfWork, contexts, clock, new NestAppLogger('ProviderDiscoveryRefresher')),
    inject: [AGENT_IDENTITY_PROVIDER_REPOSITORY, PROVIDER_DISCOVERY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
  },
  {
    provide: StartOidcSignIn,
    useFactory: (
      providers: AgentIdentityProviderRepository,
      attempts: SignInAttemptStore,
      secrets: SignInSecrets,
      sealer: SecretSealer,
      clock: Clock,
      opener: AgentSessionOpener,
      refresher: ProviderDiscoveryRefresher,
      invitations: AgentInvitationStore,
      agents: AgentRepository,
      setupCodes: SetupCodeCheck | undefined,
    ) => new StartOidcSignIn(providers, attempts, secrets, sealer, clock, opener.enabled, refresher, invitations, agents, new NestAppLogger('AgentInvitations'), setupCodes),
    inject: [
      AGENT_IDENTITY_PROVIDER_REPOSITORY, SIGN_IN_ATTEMPT_STORE, SIGN_IN_SECRETS, SECRET_SEALER, CLOCK, AgentSessionOpener, ProviderDiscoveryRefresher, AGENT_INVITATION_STORE, AGENT_REPOSITORY,
      SETUP_CODE_CHECK,
    ],
  },
  { provide: StartOwnIdentityLink, useFactory: (policy: AgentProfilePolicy, start: StartOidcSignIn) => new StartOwnIdentityLink(policy, start), inject: [AgentProfilePolicy, StartOidcSignIn] },
  {
    // ADR-0102 §4.4: the return of a link verifies the code flow with the very ports of the sign-in.
    provide: CompleteOwnIdentityLink,
    useFactory: (complete: CompleteOidcSignIn, attempts: SignInAttemptStore, providers: AgentIdentityProviderRepository, clock: Clock, link: LinkOwnIdentity) =>
      new CompleteOwnIdentityLink(
        { attempts, providers, clock, logger: new NestAppLogger(CompleteOwnIdentityLink.name), secrets: complete.secrets, sealer: complete.sealer, tokenClient: complete.tokenClient, idTokens: complete.idTokens, discovery: complete.discovery, identityLimiter: complete.identityLimiter },
        link,
      ),
    inject: [CompleteOidcSignIn, SIGN_IN_ATTEMPT_STORE, AGENT_IDENTITY_PROVIDER_REPOSITORY, CLOCK, LinkOwnIdentity],
  },
  {
    provide: CompleteOidcSignIn,
    useFactory: (
      attempts: SignInAttemptStore,
      tenant: SignInTenant,
      providers: AgentIdentityProviderRepository,
      secrets: SignInSecrets,
      sealer: SecretSealer,
      tokenClient: OidcTokenClient,
      idTokens: IdTokenVerifier,
      identityLimiter: RateLimiter,
      agents: AgentByIdentityQuery,
      opener: AgentSessionOpener,
      clock: Clock,
      store: AgentRepository,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
      refresher: ProviderDiscoveryRefresher,
      claim: ClaimInstallation,
      redeem: RedeemAgentInvitation,
    ) =>
      // ADR-0069 §6: a sign-in that started with an invitation redeems it (both modes); ADR-0052 §4: one that started with a setup code claims the installation; any other
      // admits the linked agent or provisions one (JIT).
      new CompleteOidcSignIn(attempts, tenant, providers, secrets, sealer, tokenClient, idTokens, identityLimiter, invitingAgentOf(redeem, claimingAgentOf(claim, jitAgentOf(agents, store, unitOfWork, contexts, new NestAppLogger('JitProvisioning')))), opener, clock, refresher),
    inject: [
      SIGN_IN_ATTEMPT_STORE, SIGN_IN_TENANT, AGENT_IDENTITY_PROVIDER_REPOSITORY, SIGN_IN_SECRETS, SECRET_SEALER, OIDC_TOKEN_CLIENT, ID_TOKEN_VERIFIER, EXCHANGE_IDENTITY_RATE_LIMITER,
      AGENT_BY_IDENTITY_QUERY, AgentSessionOpener, CLOCK, AGENT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ProviderDiscoveryRefresher, ClaimInstallation,
      RedeemAgentInvitation,
    ],
  },
];
