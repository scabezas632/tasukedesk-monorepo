import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { identityBudgetKey } from '../identity-budget.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryAgentSignIns } from '../../../../test/in-memory/in-memory-agent-sign-ins.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemorySignInAttemptStore } from '../../../../test/in-memory/in-memory-sign-in-attempt.store.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { Agent } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { CreateOidcProviderInput } from '../../domain/agent-identity-provider.js';
import { SetupCodeRefusedError, AuthenticationFailedError, IdentityLinkedToAnotherAgentError, IdentityProviderUnavailableError, RateLimitedError, SignInMustRestartError, TokenExchangeDisabledError } from '../../domain/identity.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../../domain/oidc-settings.js';
import { AgentSessionOpener } from '../agent-session-opener.js';
import { invitingAgentOf, RedeemAgentInvitation } from '../agent-invitation-redemption.js';
import { CompleteOidcSignIn, linkedAgentOf } from '../complete-oidc-sign-in.js';
import type { SignInAdmission } from '../complete-oidc-sign-in.js';
import type { CodeRedemption, IdTokenClaims, IdTokenExpectation, IdTokenVerifier, OidcTokenClient, SignInSecrets } from '../ports/oidc-sign-in.js';
import { SIGN_IN_ATTEMPT_TTL_SECONDS, StartOidcSignIn } from '../start-oidc-sign-in.js';
import { ProviderDiscoveryRefresher } from '../provider-discovery-refresher.js';
import { FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { AGENT_RENAMED } from '../../domain/agent.js';
import { SyncAgentDisplayName } from '../sync-agent-display-name.js';
import { AgentProfilePolicy } from '../agent-profile.policy.js';
import { LinkOwnIdentity } from '../link-own-identity.js';
import { CompleteOwnIdentityLink, StartOwnIdentityLink } from '../own-identity-link.js';
import { PersonalAccessTokenNotAllowedError } from '../../domain/personal-access-token.errors.js';
import { IdentityLinkRefusedError, SelfOnlyOperationError } from '../../domain/agent-profile.errors.js';
import { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const SUBJECT = 'subject-of-ada';

/** Predictable secrets: each `random()` is the next of a counter, digests and challenges are readable. */
class CountingSecrets implements SignInSecrets {
  private next = 0;
  random(): string {
    this.next += 1;
    return `random-${this.next}`;
  }
  challengeOf(verifier: string): string {
    return `challenge(${verifier})`;
  }
  digestOf(value: string): string {
    return `digest(${value})`;
  }
}

/** A token endpoint that answers what it is told, and records what it was asked. */
class StubTokenClient implements OidcTokenClient {
  readonly redeemed: CodeRedemption[] = [];
  outcome: Result<{ idToken: string }, AuthenticationFailedError | IdentityProviderUnavailableError> = Ok({ idToken: 'the-id-token' });
  redeem(redemption: CodeRedemption): Promise<Result<{ readonly idToken: string }, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    this.redeemed.push(redemption);
    return Promise.resolve(this.outcome);
  }
}

/** An ID token verifier that answers the claims it is given, and records the expectation. */
class StubIdTokens implements IdTokenVerifier {
  readonly expected: IdTokenExpectation[] = [];
  claims: Partial<IdTokenClaims> = {};
  failure: AuthenticationFailedError | IdentityProviderUnavailableError | undefined;
  constructor(private readonly nonceOf: () => string | undefined) {}
  verify(_idToken: string, expected: IdTokenExpectation): Promise<Result<IdTokenClaims, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    this.expected.push(expected);
    if (this.failure !== undefined) return Promise.resolve(Err(this.failure));
    return Promise.resolve(Ok({ subject: SUBJECT, nonce: this.nonceOf(), email: undefined, emailVerified: false, hostedDomain: undefined, name: undefined, picture: undefined, ...this.claims }));
  }
}

describe('the authorization code sign-in through an OIDC provider (ADR-0046 §3)', () => {
  let clock: FakeClock;
  let ctx: DomainContext;
  let providers: InMemoryAgentIdentityProviderRepository;
  let agents: InMemoryAgentRepository;
  let sessions: InMemoryAgentSessionRepository;
  let attempts: InMemorySignInAttemptStore;
  let sealer: FakeSecretSealer;
  let tokenClient: StubTokenClient;
  let idTokens: StubIdTokens;
  let limiter: BudgetRateLimiter;
  let entered: TenantId[];
  let knownTenants: Set<TenantId>;
  let start: StartOidcSignIn;
  let complete: CompleteOidcSignIn;
  let linkStart: StartOwnIdentityLink;
  let linkComplete: CompleteOwnIdentityLink;
  /** The nonce the last authorization URL asked for: what an honest provider signs. */
  let lastNonce: string | undefined;
  let discovery: FakeProviderDiscovery;
  let invitations: InMemoryAgentInvitationStore;
  let logger: FakeAppLogger;
  /** ADR-0102 §4.2: where the opener notes each sign-in. */
  let signIns: InMemoryAgentSignIns;
  /** ADR-0052 §4: the setup codes the start accepts, typed form to digest. */
  const setupCodes = { validHashOf: (typed: string, tenantId: TenantId) => Promise.resolve(typed === 'GOOD-CODE' && tenantId === TEST_TENANT_ID ? 'digest(GOOD-CODE)' : undefined) };

  const build = (sessionsEnabled = true, agentOf?: (contexts: DefaultDomainContextFactory) => SignInAdmission): void => {
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const secrets = new CountingSecrets();
    const issuer = sessionsEnabled ? { issue: (agentId: string, tenantId: TenantId) => Promise.resolve({ accessToken: `access-${agentId}@${tenantId}`, expiresIn: 900 }) } : undefined;
    const opener = new AgentSessionOpener(issuer, sessions, new FakeSessionTokens(), contexts, { maxSeconds: 36_000, idleSeconds: 7_200 }, new SyncAgentDisplayName(agents, new InMemoryUnitOfWork(), contexts, logger), { signIns, logger });
    const refresher = new ProviderDiscoveryRefresher(providers, discovery, new InMemoryUnitOfWork(), contexts, clock, new FakeAppLogger());
    start = new StartOidcSignIn(providers, attempts, secrets, sealer, clock, sessionsEnabled, refresher, invitations, agents, logger, setupCodes);
    complete = new CompleteOidcSignIn(attempts, { enter: (tenantId) => { entered.push(tenantId); return Promise.resolve(knownTenants.has(tenantId)); } }, providers, secrets, sealer, tokenClient, idTokens, limiter, agentOf?.(contexts) ?? linkedAgentOf(agents), opener, clock, refresher);
    const policy = new AgentProfilePolicy();
    linkStart = new StartOwnIdentityLink(policy, start);
    linkComplete = new CompleteOwnIdentityLink({ attempts, providers, secrets, sealer, tokenClient, idTokens, clock, discovery: refresher, logger, identityLimiter: limiter }, new LinkOwnIdentity(agents, policy, new InMemoryUnitOfWork(), contexts, providers));
  };

  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    providers = new InMemoryAgentIdentityProviderRepository();
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    attempts = new InMemorySignInAttemptStore();
    sealer = new FakeSecretSealer();
    tokenClient = new StubTokenClient();
    lastNonce = undefined;
    idTokens = new StubIdTokens(() => lastNonce);
    limiter = new BudgetRateLimiter(5);
    entered = [];
    knownTenants = new Set([TEST_TENANT_ID]);
    discovery = new FakeProviderDiscovery();
    invitations = new InMemoryAgentInvitationStore();
    logger = new FakeAppLogger();
    signIns = new InMemoryAgentSignIns();
    build();
  });

  const aProvider = async (overrides: Partial<CreateOidcProviderInput> = {}): Promise<AgentIdentityProvider> => {
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke-staff', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
      redirectUris: [CALLBACK], allowedDomains: [], jit: NO_JIT, endpoints: { authorizationEndpoint: `${ISSUER}/authorize?tenant=acme`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` }, ...overrides,
    }, ctx));
    expectOk(await providers.save(provider));
    return provider;
  };
  const reloaded = async (provider: AgentIdentityProvider): Promise<AgentIdentityProvider> => (await providers.findById(provider.id)).unwrap();
  const anAgent = async (slug = 'acme-entra', active = true): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity({ provider: slug, subject: SUBJECT }, ctx));
    if (!active) expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    return agent.id;
  };
  /** Starts a sign-in and reads back what the browser is sent with. */
  const started = async (provider = 'acme-entra', redirectUri = CALLBACK): Promise<URL> => {
    const url = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider, redirectUri })).authorizationUrl);
    lastNonce = url.searchParams.get('nonce') ?? undefined;
    return url;
  };
  const stateOf = (url: URL): string => url.searchParams.get('state') ?? '';

  describe('StartOidcSignIn', () => {
    it('sends the browser to the provider with the client, the redirect URI, the scope, a fresh state and nonce and the PKCE S256 challenge', async () => {
      await aProvider();
      const url = await started();
      expect(`${url.origin}${url.pathname}`).toBe(`${ISSUER}/authorize`);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        tenant: 'acme', response_type: 'code', client_id: 'tasuke-staff', redirect_uri: CALLBACK, scope: 'openid email profile',
        state: 'random-1', nonce: 'random-2', code_challenge: 'challenge(random-3)', code_challenge_method: 'S256',
      });
    });

    it('keeps a single-use attempt for ten minutes: the state and the nonce as digests, the verifier sealed for that attempt', async () => {
      const provider = await aProvider();
      await started();
      expect([...attempts.attempts.values()]).toEqual([{
        stateHash: 'digest(random-1)', tenantId: TEST_TENANT_ID, providerId: provider.id, redirectUri: CALLBACK, nonceHash: 'digest(random-2)',
        codeVerifier: 'sealed(sign-in-attempt:digest(random-1):code-verifier)random-3', createdAt: TTL_SAFE_EPOCH, expiresAt: new Date(TTL_SAFE_EPOCH.getTime() + SIGN_IN_ATTEMPT_TTL_SECONDS * 1000),
      }]);
    });

    it('asks Google for an account of the Workspace (`hd`): the domain when there is one, any Workspace when there are several', async () => {
      const google = { kind: 'GOOGLE_WORKSPACE' as const, slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] };
      await aProvider(google);
      expect((await started('google')).searchParams.get('hd')).toBe('acme.example.com');
      providers = new InMemoryAgentIdentityProviderRepository();
      attempts = new InMemorySignInAttemptStore();
      build();
      await aProvider({ ...google, allowedDomains: ['acme.example.com', 'acme.example.org'] });
      expect((await started('google')).searchParams.get('hd')).toBe('*');
    });

    describe('asked to show the account chooser («Probar con otra cuenta»)', () => {
      const startedChoosing = async (provider: string, selectAccount?: boolean): Promise<URL> =>
        new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider, redirectUri: CALLBACK, ...(selectAccount === undefined ? {} : { selectAccount }) })).authorizationUrl);

      it.each([
        ['OIDC', { kind: 'OIDC' as const }],
        ['GOOGLE_WORKSPACE', { kind: 'GOOGLE_WORKSPACE' as const, slug: 'chooser', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] }],
        ['GOOGLE', { kind: 'GOOGLE' as const, slug: 'chooser', issuer: GOOGLE_ISSUER }],
      ])('asks a provider of kind %s for its account chooser with the one fixed value select_account', async (_kind, overrides) => {
        await aProvider({ slug: 'chooser', ...overrides });
        expect((await startedChoosing('chooser', true)).searchParams.getAll('prompt')).toEqual(['select_account']);
      });

      it('asks for no prompt when the chooser was not asked for, or was asked against', async () => {
        await aProvider();
        expect((await startedChoosing('acme-entra')).searchParams.has('prompt')).toBe(false);
        expect((await startedChoosing('acme-entra', false)).searchParams.has('prompt')).toBe(false);
      });

      it('replaces a prompt the provider\'s own authorization endpoint carries, so only the fixed value travels', async () => {
        await aProvider({ endpoints: { authorizationEndpoint: `${ISSUER}/authorize?prompt=none`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` } });
        expect((await startedChoosing('acme-entra', true)).searchParams.getAll('prompt')).toEqual(['select_account']);
      });
    });

    it('matches the redirect URI exactly, in its normalized form', async () => {
      await aProvider();
      await started('acme-entra', 'https://ACME.desk.example.com/auth/callback');
    });

    it.each<[string, () => Promise<unknown>, string, string]>([
      ['an unknown provider', () => Promise.resolve(), 'acme-entra', CALLBACK],
      ['a bridge', async () => providers.save(expectOk(AgentIdentityProvider.create({ slug: 'acme-entra', displayName: 'A', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }, ctx))), 'acme-entra', CALLBACK],
      ['a disabled provider', async () => { const p = await reloaded(await aProvider()); expectOk(p.disable(ctx)); expectOk(await providers.save(p)); }, 'acme-entra', CALLBACK],
      ['a redirect URI the provider did not register', aProvider, 'acme-entra', 'https://evil.example.com/auth/callback'],
      ['a redirect URI that only starts like a registered one', aProvider, 'acme-entra', `${CALLBACK}/more`],
      ['a redirect URI on plain http', aProvider, 'acme-entra', 'http://acme.desk.example.com/auth/callback'],
    ])('refuses %s with the generic 401, keeping no attempt', async (_, arrange, provider, redirectUri) => {
      await arrange();
      expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider, redirectUri }), AuthenticationFailedError);
      expect(attempts.attempts.size).toBe(0);
    });

    // F82, hosted mode: the redirect URI must also be on the panel subdomain of the sign-in's organization, even when the provider registered others.
    describe('with the origin of the organization\'s panel (hosted mode)', () => {
      const GLOBEX_CALLBACK = 'https://globex.desk.example.com/auth/callback';

      it('starts with a registered redirect URI on that origin', async () => {
        await aProvider({ redirectUris: [CALLBACK, GLOBEX_CALLBACK] });
        expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, redirectOrigin: 'https://acme.desk.example.com' }));
      });

      it.each([
        ['another organization\'s panel', GLOBEX_CALLBACK, 'https://acme.desk.example.com'],
        ['another port', CALLBACK, 'https://acme.desk.example.com:8443'],
        ['another scheme', CALLBACK, 'http://acme.desk.example.com'],
      ])('refuses a registered redirect URI on %s with the generic 401, keeping no attempt', async (_, redirectUri, redirectOrigin) => {
        await aProvider({ redirectUris: [CALLBACK, GLOBEX_CALLBACK] });
        const refused = expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri, redirectOrigin }), AuthenticationFailedError);
        expect([refused.reason, refused.provider]).toEqual(['REDIRECT_URI_NOT_ALLOWED', 'acme-entra']);
        expect(attempts.attempts.size).toBe(0);
      });
    });

    // ADR-0052 §4: a sign-in that starts with the setup code of an unclaimed installation; its return claims the installation.
    it('keeps the digest of a valid setup code with the attempt', async () => {
      await aProvider();
      expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, setupCode: 'GOOD-CODE' }));
      expect([...attempts.attempts.values()].map((attempt) => attempt.setupCodeHash)).toEqual(['digest(GOOD-CODE)']);
    });

    it('refuses a setup code that is not valid with its own 401 SETUP_CODE_INVALID, keeping no attempt', async () => {
      await aProvider();
      // Its own error (401 SETUP_CODE_INVALID): the screen that typed the code must not read another refusal (a provider, a redirect URI) as a wrong code.
      expect(expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, setupCode: 'WRONG' }), SetupCodeRefusedError).code).toBe('SETUP_CODE_INVALID');
      expect(attempts.attempts.size).toBe(0);
    });

    it('refuses any setup code where no code is accepted (hosted mode wires none)', async () => {
      await aProvider();
      const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
      const refresher = new ProviderDiscoveryRefresher(providers, discovery, new InMemoryUnitOfWork(), contexts, clock, new FakeAppLogger());
      const hosted = new StartOidcSignIn(providers, attempts, new CountingSecrets(), sealer, clock, true, refresher, invitations, agents, logger);
      expectErr(await hosted.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, setupCode: 'GOOD-CODE' }), SetupCodeRefusedError);
    });

    it('keeps no setup code with an attempt that started without one', async () => {
      await aProvider();
      await started();
      expect([...attempts.attempts.values()][0]?.setupCodeHash).toBeUndefined();
    });

    // ADR-0069 §6: a sign-in that starts with an agent invitation; its return links the verified identity to the invited agent.
    describe('with an agent invitation', () => {
      /** The link value the person brings; `CountingSecrets` keeps it as `digest(INVITE)`. */
      const INVITE = 'INVITE';
      const anInvitation = async (agentId: string, providerId: string): Promise<void> => {
        expectOk(await invitations.issue({
          digest: `digest(${INVITE})`, id: 'invitation-1', agentId, providerId, issuedBy: 'admin-1', createdAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000),
        }));
      };
      const startWith = (signIn: StartOidcSignIn = start) => signIn.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, invitation: INVITE });

      it('keeps the digest of a valid invitation with the attempt, and leaves the invitation alive (the return burns it)', async () => {
        const provider = await aProvider();
        await anInvitation(await anAgent(), provider.id);
        expectOk(await startWith());
        expect([...attempts.attempts.values()].map((attempt) => attempt.invitationHash)).toEqual([`digest(${INVITE})`]);
        expect((await invitations.findValid(`digest(${INVITE})`, clock.now())).isSome()).toBe(true);
        expect(logger.warnings).toEqual([]);
      });

      it('takes an invitation where no setup code is accepted (hosted mode)', async () => {
        const provider = await aProvider();
        await anInvitation(await anAgent(), provider.id);
        const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
        const refresher = new ProviderDiscoveryRefresher(providers, discovery, new InMemoryUnitOfWork(), contexts, clock, new FakeAppLogger());
        expectOk(await startWith(new StartOidcSignIn(providers, attempts, new CountingSecrets(), sealer, clock, true, refresher, invitations, agents, logger)));
        expect([...attempts.attempts.values()][0]?.invitationHash).toBe(`digest(${INVITE})`);
      });

      it.each<[string, (providerId: string) => Promise<void>, string]>([
        ['an invitation nobody issued', async () => { await anAgent(); }, 'UNKNOWN_OR_EXPIRED'],
        ['an expired invitation', async (providerId) => { await anInvitation(await anAgent(), providerId); clock.advance({ seconds: 3600 }); }, 'UNKNOWN_OR_EXPIRED'],
        ['an invitation for another provider', async () => { await anInvitation(await anAgent(), 'another-provider-id'); }, 'PROVIDER_MISMATCH'],
        ['an invitation of a deactivated agent', async (providerId) => { await anInvitation(await anAgent('acme-entra', false), providerId); }, 'AGENT_INACTIVE'],
        ['an invitation of an agent that is gone', async (providerId) => { await anInvitation('agent-that-is-gone', providerId); }, 'AGENT_INACTIVE'],
      ])('refuses %s with the generic 401, keeping no attempt and logging the outcome, never the value', async (_, arrange, outcome) => {
        const provider = await aProvider();
        await arrange(provider.id);
        expect(expectErr(await startWith(), AuthenticationFailedError).reason).toBe('INVITATION_INVALID');
        expect(attempts.attempts.size).toBe(0);
        expect(logger.warnings).toEqual([{ event: 'agent_invitation_refused', fields: { provider: 'acme-entra', outcome } }]);
        expect(JSON.stringify(logger.lines())).not.toContain(INVITE);
      });

      it('keeps no invitation with an attempt that started without one', async () => {
        await aProvider();
        await started();
        expect([...attempts.attempts.values()][0]?.invitationHash).toBeUndefined();
      });
    });

    it('does not exist without a signing key (404, as the exchange)', async () => {
      await aProvider();
      build(false);
      expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK }), TokenExchangeDisabledError);
    });
  });

  describe('CompleteOidcSignIn', () => {
    it('opens the session of the agent who holds the identity: the code redeemed with the verifier, the ID token verified for the attempt', async () => {
      const provider = await aProvider();
      const agentId = await anAgent();
      const url = await started();
      clock.advance({ seconds: 30 });
      const opened = expectOk(await complete.execute({ state: stateOf(url), code: 'the-code' }));
      expect(opened).toEqual(expect.objectContaining({ accessToken: `access-${agentId}@${TEST_TENANT_ID}`, expiresIn: 900 }));
      expect(entered).toEqual([TEST_TENANT_ID]);
      expect(tokenClient.redeemed).toEqual([{ provider: provider.oidc(), tenantId: TEST_TENANT_ID, slug: 'acme-entra', code: 'the-code', redirectUri: CALLBACK, codeVerifier: 'random-3', urlRule: 'STRICT' }]);
      expect(idTokens.expected).toEqual([{ slug: 'acme-entra', issuers: [ISSUER], clientId: 'tasuke-staff', jwksUri: `${ISSUER}/keys`, issuedNotBefore: TTL_SAFE_EPOCH, urlRule: 'STRICT' }]);
      const [session] = sessions.snapshots();
      expect(session).toEqual(expect.objectContaining({ agentId, provider: 'acme-entra', subject: SUBJECT }));
    });

    // ADR-0102 §4.2: the session opened with the identity is its sign-in; a refused return signs nobody in.
    it('notes the instant of the sign-in for the identity it opened the session with, and nothing for a refused return', async () => {
      await aProvider();
      const agentId = await anAgent();
      const refusedUrl = await started();
      lastNonce = 'another';
      expectErr(await complete.execute({ state: stateOf(refusedUrl), code: 'c' }), AuthenticationFailedError);
      expect(await signIns.of(agentId)).toEqual([]);
      const url = await started();
      clock.advance({ seconds: 30 });
      expectOk(await complete.execute({ state: stateOf(url), code: 'the-code' }));
      expect(await signIns.of(agentId)).toEqual([{ provider: 'acme-entra', subject: SUBJECT, at: clock.now() }]);
    });

    it('uses an attempt once: the same state again is refused, and the provider is not asked', async () => {
      await aProvider();
      await anAgent();
      const url = await started();
      expectOk(await complete.execute({ state: stateOf(url), code: 'the-code' }));
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'the-code' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
      expect(tokenClient.redeemed).toHaveLength(1);
    });

    it('refuses an attempt that expired, and an unknown state', async () => {
      await aProvider();
      await anAgent();
      const url = await started();
      clock.advance({ seconds: SIGN_IN_ATTEMPT_TTL_SECONDS });
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
      expect(expectErr(await complete.execute({ state: 'never-issued', code: 'c' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
      expect(tokenClient.redeemed).toEqual([]);
    });

    it.each<[string, (url: URL) => void, string]>([
      ['an ID token with another nonce', () => { lastNonce = 'another'; }, 'NONCE_MISMATCH'],
      ['an ID token without a nonce', () => { lastNonce = undefined; }, 'NONCE_MISMATCH'],
      ['a code the provider refuses', () => { tokenClient.outcome = Err(new AuthenticationFailedError('CODE_REJECTED', 'acme-entra')); }, 'CODE_REJECTED'],
      ['an ID token that does not verify', () => { idTokens.failure = new AuthenticationFailedError('BAD_SIGNATURE', 'acme-entra'); }, 'BAD_SIGNATURE'],
    ])('refuses %s with the generic 401, opening no session', async (_, arrange, reason) => {
      await aProvider();
      await anAgent();
      const url = await started();
      arrange(url);
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe(reason);
      expect(sessions.snapshots()).toEqual([]);
    });

    // ADR-0052: a return that started with a setup code and was not let in failed its claim; the log says so, not that an agent was missing.
    it('logs a refused claim of the installation as such', async () => {
      await aProvider();
      const url = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, setupCode: 'GOOD-CODE' })).authorizationUrl);
      lastNonce = url.searchParams.get('nonce') ?? undefined;
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('SETUP_CLAIM_REFUSED');
    });

    // ADR-0069 §6-§7: the attempt carries the digest of the invitation the sign-in started with, so the return redeems it (the value never travels again).
    describe('with an agent invitation', () => {
      const withRedeem = (): void => build(true, (contexts) => invitingAgentOf(new RedeemAgentInvitation(agents, agents, invitations, new InMemoryEventRecorder(), new InMemoryUnitOfWork(), contexts, logger), linkedAgentOf(agents)));
      const startedWithInvitation = async (agentId: string, providerId: string): Promise<URL> => {
        expectOk(await invitations.issue({
          digest: 'digest(INVITE)', id: 'invitation-1', agentId, providerId, issuedBy: 'admin-1', createdAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000),
        }));
        const url = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, invitation: 'INVITE' })).authorizationUrl);
        lastNonce = url.searchParams.get('nonce') ?? undefined;
        return url;
      };
      const anUnlinkedAgent = async (): Promise<string> => {
        const agent = expectOk(Agent.register({ displayName: 'Grace' }, ctx));
        expectOk(await agents.save(agent));
        return agent.id;
      };

      it('links the identity to the invited agent and opens its session, burning the invitation', async () => {
        withRedeem();
        const provider = await aProvider();
        const agentId = await anUnlinkedAgent();
        const url = await startedWithInvitation(agentId, provider.id);
        expect(expectOk(await complete.execute({ state: stateOf(url), code: 'c' }))).toEqual(expect.objectContaining({ accessToken: `access-${agentId}@${TEST_TENANT_ID}` }));
        expect(agents.snapshots().find((row) => row.id === agentId)?.identities).toEqual([{ provider: 'acme-entra', subject: SUBJECT }]);
        expect((await invitations.findValid('digest(INVITE)', clock.now())).isSome()).toBe(false);
        expect(await signIns.of(agentId)).toEqual([{ provider: 'acme-entra', subject: SUBJECT, at: clock.now() }]); // ADR-0102 §4.2: the redeem signed the person in
      });

      it('answers an identity of another agent with its own error, opening no session', async () => {
        withRedeem();
        const provider = await aProvider();
        await anAgent();
        const url = await startedWithInvitation(await anUnlinkedAgent(), provider.id);
        expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), IdentityLinkedToAnotherAgentError);
        expect(sessions.snapshots()).toEqual([]);
      });

      it('logs a refused redeem as such, with the generic 401', async () => {
        withRedeem();
        const provider = await aProvider();
        const url = await startedWithInvitation(await anUnlinkedAgent(), provider.id);
        await invitations.removeOf((await invitations.findValid('digest(INVITE)', clock.now())).unwrap().agentId, clock.now());
        expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('INVITATION_REDEEM_REFUSED');
        expect(logger.warnings).toContainEqual({ event: 'agent_invitation_refused', fields: { provider: provider.slug, outcome: 'UNKNOWN_OR_EXPIRED' } });
      });
    });

    it('refuses an identity no active agent holds: unknown, or deactivated (never revived)', async () => {
      await aProvider();
      let url = await started();
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('AGENT_UNAVAILABLE');
      await anAgent('acme-entra', false);
      url = await started();
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('AGENT_UNAVAILABLE');
    });

    it('refuses when the provider was disabled, or its redirect URI unregistered, after the attempt started', async () => {
      let provider = await reloaded(await aProvider());
      await anAgent();
      let url = await started();
      expectOk(provider.disable(ctx));
      expectOk(await providers.save(provider));
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('PROVIDER_DISABLED');
      provider = await reloaded(provider);
      expectOk(provider.enable(ctx));
      expectOk(await providers.save(provider));
      url = await started();
      provider = await reloaded(provider);
      const settings = provider.oidc();
      if (settings === undefined) throw new Error('an OIDC provider');
      expectOk(provider.updateOidc({ ...settings, discoveredAt: undefined, displayName: 'Acme', endpoints: settings, redirectUris: ['https://acme.desk.example.com/other'] }, ctx));
      expectOk(await providers.save(provider));
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('REDIRECT_URI_NOT_ALLOWED');
    });

    it('refuses an attempt whose organization the directory no longer holds', async () => {
      await aProvider();
      const url = await started();
      knownTenants = new Set([OTHER_TENANT_ID]);
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'c' }), AuthenticationFailedError).reason).toBe('UNKNOWN_TENANT');
    });

    it('spends the budget of the verified identity (organization, provider, subject): 429 once it is spent', async () => {
      limiter = new BudgetRateLimiter(1);
      build();
      await aProvider();
      await anAgent();
      expectOk(await complete.execute({ state: stateOf(await started()), code: 'c' }));
      expectErr(await complete.execute({ state: stateOf(await started()), code: 'c' }), RateLimitedError);
    });

    describe('Google Workspace', () => {
      const google = { kind: 'GOOGLE_WORKSPACE' as const, slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] };

      it('takes the ID token under either spelling of Google\'s issuer, with an `hd` of the Workspace', async () => {
        await aProvider(google);
        await anAgent('google');
        idTokens.claims = { hostedDomain: 'ACME.example.com' };
        expectOk(await complete.execute({ state: stateOf(await started('google')), code: 'c' }));
        expect(idTokens.expected[0]?.issuers).toEqual(['https://accounts.google.com', 'accounts.google.com']);
      });

      it.each([['another Workspace', 'other.example.com'], ['a personal account (no `hd`)', undefined]])('refuses %s', async (_, hostedDomain) => {
        await aProvider(google);
        await anAgent('google');
        idTokens.claims = { hostedDomain };
        expect(expectErr(await complete.execute({ state: stateOf(await started('google')), code: 'c' }), AuthenticationFailedError).reason).toBe('DOMAIN_NOT_ALLOWED');
      });
    });
  });

  // F38: a provider of the installation (AGENT_IDENTITY_PROVIDERS, single mode) follows the installation's URL rule: a panel on this machine may be its redirect URI, and
  // the provider's URLs are fetched with the installation's fetch.
  describe('through a provider of the environment (F38)', () => {
    const LOCAL = 'http://localhost:4010/oidc';
    const LOCAL_CALLBACK = 'http://localhost:3001/auth/oidc/callback';
    const anEnvironmentProvider = async (): Promise<AgentIdentityProvider> => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironmentOidc({
        kind: 'OIDC', slug: 'dev-oidc', displayName: 'Dev', issuer: LOCAL, clientId: 'tasuke-dev', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
        redirectUris: [LOCAL_CALLBACK], allowedDomains: [], jit: NO_JIT, endpoints: { authorizationEndpoint: `${LOCAL}/authorize`, tokenEndpoint: `${LOCAL}/token`, jwksUri: `${LOCAL}/keys` },
      }, ctx));
      expectOk(await providers.save(provider));
      return provider;
    };

    it('signs in with a loopback redirect URI, the token and the key set fetched under the installation\'s rule', async () => {
      await anEnvironmentProvider();
      await anAgent('dev-oidc');
      const url = await started('dev-oidc', LOCAL_CALLBACK);
      expect(url.searchParams.get('redirect_uri')).toBe(LOCAL_CALLBACK);
      expectOk(await complete.execute({ state: stateOf(url), code: 'the-code' }));
      expect(tokenClient.redeemed.map((redemption) => redemption.urlRule)).toEqual(['INSTALLATION']);
      expect(idTokens.expected.map((expected) => expected.urlRule)).toEqual(['INSTALLATION']);
    });

    // F53: a public issuer of the environment keeps the installation's rule for its redirect URIs (a panel on this machine), never for the endpoints its document names.
    it('fetches the token and the key set of a public issuer of the environment under the strict rule, its loopback redirect URI still allowed', async () => {
      expectOk(await providers.save(expectOk(AgentIdentityProvider.fromEnvironmentOidc({
        kind: 'OIDC', slug: 'acme-env', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke-staff', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
        redirectUris: [LOCAL_CALLBACK], allowedDomains: [], jit: NO_JIT, endpoints: { authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` },
      }, ctx))));
      await anAgent('acme-env');
      expectOk(await complete.execute({ state: stateOf(await started('acme-env', LOCAL_CALLBACK)), code: 'the-code' }));
      expect([tokenClient.redeemed.map((r) => r.urlRule), idTokens.expected.map((e) => e.urlRule)]).toEqual([['STRICT'], ['STRICT']]);
    });

    it('still refuses a loopback redirect URI for a provider of the organization, and fetches its URLs under the strict rule', async () => {
      await aProvider({ redirectUris: [CALLBACK] });
      expect(expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: LOCAL_CALLBACK }), AuthenticationFailedError).reason).toBe('REDIRECT_URI_NOT_ALLOWED');
      await anAgent();
      expectOk(await complete.execute({ state: stateOf(await started()), code: 'the-code' }));
      expect([tokenClient.redeemed.map((r) => r.urlRule), idTokens.expected.map((e) => e.urlRule)]).toEqual([['STRICT'], ['STRICT']]);
    });
  });

  // F41: the discovery metadata is read again when it is a day old (at the start of a sign-in) or after the provider's token endpoint or key set failed (at its end).
  describe('the discovery metadata kept fresh (F41)', () => {
    it('starts with the endpoints read again when they are more than a day old, and with the stored ones when they are not', async () => {
      await aProvider();
      expect((await started()).searchParams.get('tenant')).toBe('acme');
      expect(discovery.asked).toEqual([]);
      clock.advance({ seconds: 24 * 3600 + 1 });
      const url = await started();
      expect([`${url.origin}${url.pathname}`, url.searchParams.get('tenant')]).toEqual([`${ISSUER}/authorize`, null]);
      expect(discovery.asked).toEqual([{ issuer: ISSUER, method: 'client_secret_basic' }]);
    });

    it.each<[string, () => void]>([
      ['a token endpoint that cannot answer', () => { tokenClient.outcome = Err(new IdentityProviderUnavailableError('acme-entra', 'TOKEN_ENDPOINT_FAILED')); }],
      ['a key set that cannot be read', () => { idTokens.failure = new IdentityProviderUnavailableError('acme-entra', 'JWKS_FETCH_FAILED'); }],
      ['a key the key set does not know', () => { idTokens.failure = new AuthenticationFailedError('UNKNOWN_KEY', 'acme-entra'); }],
    ])('reads the document again after %s, and still refuses that sign-in', async (_, fail) => {
      await aProvider();
      await anAgent();
      const url = await started();
      fail();
      expect((await complete.execute({ state: stateOf(url), code: 'the-code' })).isErr()).toBe(true);
      expect(discovery.asked).toEqual([{ issuer: ISSUER, method: 'client_secret_basic' }]);
    });

    it('does not read it again after a refusal that says nothing of the provider (a nonce that does not match)', async () => {
      await aProvider();
      await anAgent();
      const url = await started();
      lastNonce = 'another';
      expect(expectErr(await complete.execute({ state: stateOf(url), code: 'the-code' }), AuthenticationFailedError).reason).toBe('NONCE_MISMATCH');
      expect(discovery.asked).toEqual([]);
    });
  });

  // F47: a sign-in whose attempt could not be kept hands out no authorization URL: the return could never be completed.
  it('answers no authorization URL when the attempt could not be saved, and returns why', async () => {
    await aProvider();
    attempts.save = () => Promise.resolve(Err(new ConcurrencyError('SignInAttempt', 'digest(random-1)')));
    expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK }), ConcurrencyError);
  });

  // F48: the attempt is consumed before the provider is asked (the code is single use at the provider anyway), so a provider that cannot answer ends this attempt:
  // the answer says to start a new sign-in, and a retry of the same state and code is the generic 401.
  it('answers that the sign-in must start again when the provider cannot answer, and refuses a retry of the same return', async () => {
    await aProvider();
    await anAgent();
    const url = await started();
    tokenClient.outcome = Err(new IdentityProviderUnavailableError('acme-entra', 'TOKEN_ENDPOINT_FAILED'));
    const error = expectErr(await complete.execute({ state: stateOf(url), code: 'the-code' }), SignInMustRestartError);
    expect([error.code, error.provider, error.reason]).toEqual(['SIGN_IN_RESTART_REQUIRED', 'acme-entra', 'TOKEN_ENDPOINT_FAILED']);
    tokenClient.outcome = Ok({ idToken: 'the-id-token' });
    expect(expectErr(await complete.execute({ state: stateOf(url), code: 'the-code' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
    expectOk(await complete.execute({ state: stateOf(await started()), code: 'the-code' }));
  });

  // F52, ADR-0047: personal Google accounts: Google's issuer in either spelling, no `hd` asked for nor checked.
  it('signs a personal Google account in through the GOOGLE kind: no hd in the authorization request, none required in the ID token', async () => {
    await aProvider({ kind: 'GOOGLE', slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: [] });
    await anAgent('google');
    const url = await started('google');
    expect(url.searchParams.has('hd')).toBe(false);
    idTokens.claims = { email: 'solo@gmail.com', emailVerified: true, hostedDomain: undefined };
    expectOk(await complete.execute({ state: stateOf(url), code: 'the-code' }));
    expect(idTokens.expected[0]?.issuers).toEqual(['https://accounts.google.com', 'accounts.google.com']);
  });

  // ADR-0102 §3.2-§3.4, §2.7: the name and the picture of a sign-in through a provider the organization trusts.
  describe('the profile of the sign-in (ADR-0102)', () => {
    const WORKSPACE = { kind: 'GOOGLE_WORKSPACE' as const, slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] };
    const PERSONAL = { kind: 'GOOGLE' as const, slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: [] };
    const signedInThrough = async (overrides: Partial<CreateOidcProviderInput>, claims: Partial<IdTokenClaims>): Promise<string> => {
      await aProvider(overrides);
      const agentId = await anAgent(overrides.slug ?? 'acme-entra');
      idTokens.claims = { ...(overrides.kind === 'GOOGLE_WORKSPACE' ? { hostedDomain: 'acme.example.com' } : {}), ...claims };
      expectOk(await complete.execute({ state: stateOf(await started(overrides.slug ?? 'acme-entra')), code: 'c' }));
      return agentId;
    };
    const nameOf = async (agentId: string): Promise<string> => (await agents.findById(agentId)).unwrap().toSnapshot().displayName;
    const renames = () => agents.outbox.filter((event) => event.type === AGENT_RENAMED);

    it.each([['OIDC', { kind: 'OIDC' as const }], ['GOOGLE_WORKSPACE', WORKSPACE]])('takes the name of a %s provider, last sign-in wins, and records who renamed it without the name', async (_, overrides) => {
      const agentId = await signedInThrough(overrides, { name: '  Ada Lovelace ' });
      expect(await nameOf(agentId)).toBe('Ada Lovelace');
      expect(renames().map((event) => event.payload)).toEqual([{ agentId, provider: 'slug' in overrides ? overrides.slug : 'acme-entra' }]);
      expect(JSON.stringify(agents.outbox)).not.toContain('Lovelace');
    });

    it('never takes the name of a personal Google account (ADR-0047): it stays the one given at the start', async () => {
      const agentId = await signedInThrough(PERSONAL, { name: 'Somebody Else' });
      expect(await nameOf(agentId)).toBe('Ada');
      expect(renames()).toEqual([]);
    });

    it('saves nothing when the name is the one the agent has', async () => {
      const save = vi.spyOn(agents, 'save');
      await signedInThrough({ kind: 'OIDC' }, { name: 'Ada' });
      expect(renames()).toEqual([]);
      expect(save).toHaveBeenCalledOnce(); // the agent of the test, never again by the sign-in
    });

    it('changes nothing and says nothing when the token carries no name', async () => {
      const agentId = await signedInThrough({ kind: 'OIDC' }, { name: undefined });
      expect(await nameOf(agentId)).toBe('Ada');
      expect(logger.lines()).toEqual([]);
    });

    it.each([
      ['an empty name', '   ', 'EMPTY_CLAIM'],
      ['a name with control characters', 'Ada\u0000Lovelace', 'INVALID_CLAIM'],
      ['a name with a bidi override', 'Ada\u202ELovelace', 'INVALID_CLAIM'],
      ['a name over 255 characters', 'A'.repeat(256), 'INVALID_CLAIM'],
    ])('keeps the name and still signs in with %s, logging why with ids only', async (_, name, reason) => {
      const agentId = await signedInThrough({ kind: 'OIDC' }, { name });
      expect(await nameOf(agentId)).toBe('Ada');
      expect(renames()).toEqual([]);
      expect(logger.warnings).toEqual([{ event: 'agent_display_name_sync_skipped', fields: { reason, agentId, provider: 'acme-entra' } }]);
    });

    it('still signs in when the rename cannot be saved: the next sign-in tries again', async () => {
      await aProvider({ kind: 'OIDC' });
      const agentId = await anAgent();
      const save = vi.spyOn(agents, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Agent', agentId)));
      idTokens.claims = { name: 'Ada Lovelace' };
      expectOk(await complete.execute({ state: stateOf(await started()), code: 'c' }));
      expect(save).toHaveBeenCalledOnce();
      expect(sessions.snapshots()).toHaveLength(1);
      expect(logger.warnings).toEqual([{ event: 'agent_display_name_sync_failed', fields: { reason: 'CONCURRENCY', agentId, provider: 'acme-entra' } }]);
      save.mockRejectedValueOnce(new Error('the store did not answer'));
      expectOk(await complete.execute({ state: stateOf(await started()), code: 'c' }));
      expect(logger.warnings.at(-1)).toEqual({ event: 'agent_display_name_sync_failed', fields: { reason: 'ERROR', agentId, provider: 'acme-entra' } });
      expect(JSON.stringify(logger.lines())).not.toContain('Lovelace');
    });

    describe('the picture of the provider (§2.7): kept on the session, never logged', () => {
      const PICTURE = 'https://lh3.example.com/a/ada.jpg';

      it.each([['OIDC', { kind: 'OIDC' as const }], ['GOOGLE_WORKSPACE', WORKSPACE]])('keeps the https picture of a %s sign-in on its session', async (_, overrides) => {
        await signedInThrough(overrides, { picture: PICTURE });
        expect(sessions.snapshots().map((session) => session.pictureUrl)).toEqual([PICTURE]);
        expect(JSON.stringify([logger.lines(), agents.outbox, sessions.outbox])).not.toContain('lh3');
      });

      it.each([
        ['of a personal Google account', PERSONAL, PICTURE],
        ['that is not https', { kind: 'OIDC' as const }, 'http://lh3.example.com/a/ada.jpg'],
        ['that is missing', { kind: 'OIDC' as const }, undefined],
      ])('keeps no picture %s', async (_, overrides, picture) => {
        await signedInThrough(overrides, { picture });
        expect(sessions.snapshots()[0]).not.toHaveProperty('pictureUrl');
      });
    });
  });

  // ADR-0102 §4.4: the agent links an identity of another provider of its organization through the same code flow, bound to the agent of the session.
  describe('linking another identity of the signed-in agent', () => {
    const OTHER = 'subject-at-the-other-provider';
    const actorOf = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
    const linkStarted = async (agentId: string): Promise<URL> => {
      const url = new URL(expectOk(await linkStart.execute({ actor: actorOf(agentId), provider: 'other-sso', redirectUri: CALLBACK })).authorizationUrl);
      lastNonce = url.searchParams.get('nonce') ?? undefined;
      return url;
    };
    const otherProvider = () => aProvider({ slug: 'other-sso', issuer: 'https://login.other.example.com' });

    // ADR-0131 §5: a request that came through a personal access token neither starts a link nor finishes one.
    it('refuses to start a link, and to finish one, for a request that came through a personal access token; the attempt is not spent', async () => {
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      const byToken: ActorRef = { ...actorOf(ada), credential: 'PERSONAL_ACCESS_TOKEN' } as ActorRef;
      expectErr(await linkStart.execute({ actor: byToken, provider: 'other-sso', redirectUri: CALLBACK }), PersonalAccessTokenNotAllowedError);
      expect(attempts.attempts.size).toBe(0);
      const url = await linkStarted(ada); // the session path of the same agent starts it
      idTokens.claims = { subject: OTHER };
      expectErr(await linkComplete.execute({ actor: byToken, state: stateOf(url), code: 'the-code' }), PersonalAccessTokenNotAllowedError);
      expectOk(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(url), code: 'the-code' })); // still there for the session
    });

    it('starts the code flow with the account chooser, bound to the agent of the session, and links the verified identity on the return', async () => {
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      const url = await linkStarted(ada);
      expect(url.searchParams.get('prompt')).toBe('select_account');
      expect([...attempts.attempts.values()][0]).toMatchObject({ linkAgentId: ada });
      idTokens.claims = { subject: OTHER };
      expectOk(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(url), code: 'the-code' }));
      expect((await agents.findById(ada)).unwrap().toSnapshot().identities).toEqual([{ provider: 'acme-entra', subject: SUBJECT }, { provider: 'other-sso', subject: OTHER }]);
      expect(await sessions.findActiveByAgent(ada)).toEqual([]); // a link opens no session
      expect(await signIns.of(ada)).toEqual([]); // ADR-0102 §4.2: so it is no sign-in either
    });

    it('refuses the return of a link to another agent than the one that started it, and spends the attempt', async () => {
      await aProvider();
      await otherProvider();
      const [ada, grace] = [await anAgent(), await anAgent('acme-entra-2')];
      const url = await linkStarted(ada);
      expect(expectErr(await linkComplete.execute({ actor: actorOf(grace), state: stateOf(url), code: 'the-code' }), IdentityLinkRefusedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
      expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(url), code: 'the-code' }), IdentityLinkRefusedError);
      expect(tokenClient.redeemed).toEqual([]);
    });

    it('never signs anybody in with a link attempt, nor links with a sign-in attempt', async () => {
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      expect(expectErr(await complete.execute({ state: stateOf(await linkStarted(ada)), code: 'the-code' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
      expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(await started('other-sso')), code: 'the-code' }), IdentityLinkRefusedError);
    });

    it('refuses an identity another agent holds (409), and a token that does not verify', async () => {
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      await anAgent('other-sso'); // another agent holds SUBJECT at other-sso
      expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(await linkStarted(ada)), code: 'the-code' }), IdentityAlreadyLinkedError);
      idTokens.failure = new AuthenticationFailedError('BAD_SIGNATURE', 'other-sso');
      expect(expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(await linkStarted(ada)), code: 'the-code' }), IdentityLinkRefusedError).reason).toBe('BAD_SIGNATURE');
    });

    it('refuses the return of a link when its provider was disabled since the start, and spends the attempt', async () => {
      await aProvider();
      const other = await otherProvider();
      const ada = await anAgent();
      const url = await linkStarted(ada);
      const disabled = await reloaded(other);
      expectOk(disabled.disable(ctx));
      expectOk(await providers.save(disabled));
      expect(expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(url), code: 'the-code' }), IdentityLinkRefusedError).reason).toBe('PROVIDER_DISABLED');
      expect(tokenClient.redeemed).toEqual([]);
      expect(logger.warnings).toContainEqual({ event: 'own_identity_link_refused', fields: { reason: 'PROVIDER_DISABLED' } });
    });

    it('refuses the return of a link whose redirect URI the provider no longer registers', async () => {
      await aProvider();
      const other = await otherProvider();
      const ada = await anAgent();
      const url = await linkStarted(ada);
      const snapshot = (await reloaded(other)).toSnapshot();
      if (snapshot.settings.kind === 'BRIDGE') throw new Error('an OIDC provider was expected');
      expectOk(await providers.save(AgentIdentityProvider.fromSnapshot({ ...snapshot, settings: { ...snapshot.settings, redirectUris: ['https://elsewhere.example.com/callback'] } })));
      expect(expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(url), code: 'the-code' }), IdentityLinkRefusedError).reason).toBe('REDIRECT_URI_NOT_ALLOWED');
      expect(tokenClient.redeemed).toEqual([]);
    });

    it('passes on that the provider could not answer (start again), never turned into a refusal of the link', async () => {
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      tokenClient.outcome = Err(new IdentityProviderUnavailableError('other-sso', 'TOKEN_ENDPOINT_FAILED'));
      expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(await linkStarted(ada)), code: 'the-code' }), SignInMustRestartError);
      expect((await agents.findById(ada)).unwrap().toSnapshot().identities).toEqual([{ provider: 'acme-entra', subject: SUBJECT }]);
    });

    it('spends the budget of the verified identity, the one its sign-ins spend: 429 once it is spent, and nothing is linked', async () => {
      limiter = new BudgetRateLimiter(1);
      build();
      await aProvider();
      await otherProvider();
      const ada = await anAgent();
      idTokens.claims = { subject: OTHER };
      const spent: string[] = [];
      const consume = limiter.consume.bind(limiter);
      limiter.consume = (key) => {
        spent.push(key);
        return consume(key);
      };
      expectErr(await complete.execute({ state: stateOf(await started('other-sso')), code: 'c' }), AuthenticationFailedError); // a sign-in as that identity spent its one unit (nobody holds it yet)
      const limited = expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(await linkStarted(ada)), code: 'the-code' }), RateLimitedError);
      expect(limited.retryAfterSeconds).toBeGreaterThan(0);
      const key = identityBudgetKey({ tenantId: TEST_TENANT_ID, provider: 'other-sso', subject: OTHER });
      expect(spent).toEqual([key, key]);
      expect((await agents.findById(ada)).unwrap().toSnapshot().identities).toEqual([{ provider: 'acme-entra', subject: SUBJECT }]);
    });

    it('refuses to start a link for anybody but an agent, and for a provider the organization does not have', async () => {
      await aProvider();
      expectErr(await linkStart.execute({ actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p', apiKeyId: 'k', scopes: [] }, provider: 'acme-entra', redirectUri: CALLBACK }), SelfOnlyOperationError);
      expect(expectErr(await linkStart.execute({ actor: actorOf(await anAgent()), provider: 'nowhere', redirectUri: CALLBACK }), IdentityLinkRefusedError).reason).toBe('UNKNOWN_PROVIDER');
    });
  });

  // ADR-0103 §2 steps 2-3: a sign-in whose purpose is an MCP authorization binds the verified identity to it and never opens a panel session.
  describe('the purpose MCP_AUTHORIZATION', () => {
    const startedFor = async (reference: string): Promise<URL> => {
      const url = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, mcpAuthorization: reference })).authorizationUrl);
      lastNonce = url.searchParams.get('nonce') ?? undefined;
      return url;
    };

    it('identifies the active agent of the identity for the authorization it was started for, and opens no session', async () => {
      await aProvider();
      const agentId = await anAgent();
      const url = await startedFor('ref-1');
      const identified = expectOk(await complete.identify({ state: stateOf(url), code: 'the-code', mcpAuthorization: 'ref-1' }));
      expect(identified).toEqual({ tenantId: TEST_TENANT_ID, agentId, provider: 'acme-entra', subject: SUBJECT });
      expect(sessions.snapshots()).toEqual([]);
    });

    it('never opens a panel session from an MCP attempt, nor binds a panel attempt or another authorization', async () => {
      await aProvider();
      await anAgent();
      expect(expectErr(await complete.execute({ state: stateOf(await startedFor('ref-1')), code: 'c' }), AuthenticationFailedError).reason).toBe('SIGN_IN_PURPOSE_MISMATCH');
      expect(expectErr(await complete.identify({ state: stateOf(await started()), code: 'c', mcpAuthorization: 'ref-1' }), AuthenticationFailedError).reason).toBe('SIGN_IN_PURPOSE_MISMATCH');
      expect(expectErr(await complete.identify({ state: stateOf(await startedFor('ref-1')), code: 'c', mcpAuthorization: 'ref-2' }), AuthenticationFailedError).reason).toBe('SIGN_IN_PURPOSE_MISMATCH');
      expect(sessions.snapshots()).toEqual([]);
    });

    it('accepts no invitation nor setup code in the same sign-in', async () => {
      await aProvider();
      for (const extra of [{ invitation: 'INVITE' }, { setupCode: 'GOOD-CODE' }]) {
        const refused = expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, mcpAuthorization: 'ref-1', ...extra }), AuthenticationFailedError);
        expect(refused.reason).toBe('SIGN_IN_PURPOSE_MISMATCH');
      }
    });

    it('refuses an identity no active agent holds, as any sign-in', async () => {
      await aProvider();
      await anAgent('acme-entra', false);
      expect(expectErr(await complete.identify({ state: stateOf(await startedFor('ref-1')), code: 'c', mcpAuthorization: 'ref-1' }), AuthenticationFailedError).reason).toBe('AGENT_UNAVAILABLE');
    });

    // User decision 2026-11-09 (ADR-0103 §2): an MCP sign-in only lends the identity to the authorization. ADR-0102 §3.2 is the panel's sign-in alone.
    it.each([
      ['OIDC', { kind: 'OIDC' as const }],
      ['GOOGLE_WORKSPACE', { kind: 'GOOGLE_WORKSPACE' as const, slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] }],
    ])('never takes the name nor the picture of a %s provider: the agent stays as it was and nobody is told of a rename', async (_, overrides) => {
      await aProvider(overrides);
      const slug = 'slug' in overrides ? overrides.slug : 'acme-entra';
      const agentId = await anAgent(slug);
      const before = (await agents.findById(agentId)).unwrap().toSnapshot();
      idTokens.claims = { ...(overrides.kind === 'GOOGLE_WORKSPACE' ? { hostedDomain: 'acme.example.com' } : {}), name: 'Ada Lovelace', picture: 'https://lh3.example.com/a/ada.jpg' };
      const url = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: slug, redirectUri: CALLBACK, mcpAuthorization: 'ref-1' })).authorizationUrl);
      lastNonce = url.searchParams.get('nonce') ?? undefined;
      expectOk(await complete.identify({ state: stateOf(url), code: 'c', mcpAuthorization: 'ref-1' }));
      expect((await agents.findById(agentId)).unwrap().toSnapshot()).toEqual(before);
      expect(agents.outbox.filter((event) => event.type === AGENT_RENAMED)).toEqual([]);
      expect(sessions.snapshots()).toEqual([]); // the picture of the provider lives only on a panel session (ADR-0102 §9.1)
      expect(await signIns.of(agentId)).toEqual([]); // nor is it a sign-in of the profile (§4.2)
    });

    describe('never mixed with the link of an identity (ADR-0102 §4.4): an attempt has one purpose', () => {
      const actorOf = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
      const OTHER = { slug: 'other-sso', issuer: 'https://login.other.example.com' };
      const linkStarted = async (agentId: string): Promise<URL> => {
        const url = new URL(expectOk(await linkStart.execute({ actor: actorOf(agentId), provider: 'other-sso', redirectUri: CALLBACK })).authorizationUrl);
        lastNonce = url.searchParams.get('nonce') ?? undefined;
        return url;
      };
      const identitiesOf = async (agentId: string) => (await agents.findById(agentId)).unwrap().toSnapshot().identities;

      it('refuses to start an attempt that would be both a link and an MCP authorization, and keeps nothing', async () => {
        await aProvider();
        const ada = await anAgent();
        const refused = expectErr(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', redirectUri: CALLBACK, mcpAuthorization: 'ref-1', linkAgentId: ada }), AuthenticationFailedError);
        expect(refused.reason).toBe('SIGN_IN_PURPOSE_MISMATCH');
        expect(attempts.attempts.size).toBe(0);
      });

      it('never binds an MCP authorization with the return of a link, nor completes a link with the return of an MCP sign-in', async () => {
        await aProvider();
        await aProvider(OTHER);
        const ada = await anAgent();
        idTokens.claims = { subject: 'subject-at-the-other-provider' };
        expect(expectErr(await complete.identify({ state: stateOf(await linkStarted(ada)), code: 'c', mcpAuthorization: 'ref-1' }), AuthenticationFailedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
        const mcp = new URL(expectOk(await start.execute({ tenantId: TEST_TENANT_ID, provider: 'other-sso', redirectUri: CALLBACK, mcpAuthorization: 'ref-1' })).authorizationUrl);
        lastNonce = mcp.searchParams.get('nonce') ?? undefined;
        expect(expectErr(await linkComplete.execute({ actor: actorOf(ada), state: stateOf(mcp), code: 'c' }), IdentityLinkRefusedError).reason).toBe('UNKNOWN_SIGN_IN_ATTEMPT');
        expect(await identitiesOf(ada)).toEqual([{ provider: 'acme-entra', subject: SUBJECT }]);
        expect(tokenClient.redeemed).toEqual([]);
      });

      it('refuses a stored attempt that somehow carries both purposes, at either door', async () => {
        await aProvider();
        await aProvider(OTHER);
        const ada = await anAgent();
        idTokens.claims = { subject: 'subject-at-the-other-provider' };
        const both = async (): Promise<string> => {
          const url = await linkStarted(ada);
          for (const [key, attempt] of attempts.attempts) attempts.attempts.set(key, { ...attempt, mcpAuthorization: 'ref-1' });
          return stateOf(url);
        };
        expectErr(await linkComplete.execute({ actor: actorOf(ada), state: await both(), code: 'c' }), IdentityLinkRefusedError);
        expectErr(await complete.identify({ state: await both(), code: 'c', mcpAuthorization: 'ref-1' }), AuthenticationFailedError);
        expect(await identitiesOf(ada)).toEqual([{ provider: 'acme-entra', subject: SUBJECT }]);
      });
    });
  });
});
