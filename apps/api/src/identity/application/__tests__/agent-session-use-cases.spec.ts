import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetRateLimiter, UnlimitedRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryAgentSignIns } from '../../../../test/in-memory/in-memory-agent-sign-ins.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok, Some } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { Agent } from '../../domain/agent.js';
import type { AgentByIdentityQuery } from '../ports/agent-by-identity.query.js';
import { AGENT_SESSION_REVOKED, AGENT_SESSION_STARTED, REFRESH_GRACE_SECONDS } from '../../domain/agent-session.js';
import type { AgentSessionPolicy } from '../../domain/agent-session.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError, TokenExchangeDisabledError } from '../../domain/identity.errors.js';
import { AgentSessionOpener } from '../agent-session-opener.js';
import { OpenAgentSession } from '../open-agent-session.js';
import type { OpenedAgentSession } from '../open-agent-session.js';
import type { AgentTokenIssuer, ExternalIdentity, ExternalTokenVerifier } from '../ports/agent-tokens.js';
import { RefreshAgentSession } from '../refresh-agent-session.js';
import { RevokeAgentSession } from '../revoke-agent-session.js';
import { GetCurrentSessionIdentity } from '../get-current-session-identity.js';
import { SyncAgentDisplayName } from '../sync-agent-display-name.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { AGENT_RENAMED } from '../../domain/agent.js';
import type { AgentActorRef } from '../actor-ref.assembler.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { admissionOf } from '../../../../test/support/admission.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';

class StubVerifier implements ExternalTokenVerifier {
  constructor(private outcome: Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>) {}
  verify(): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    return Promise.resolve(this.outcome);
  }
}
/** The token names the agent AND the tenant the session belongs to (Q5 of ADR-0030). */
const issuer: AgentTokenIssuer = { issue: (agentId, tenantId) => Promise.resolve({ accessToken: `access-for-${agentId}@${tenantId}`, expiresIn: 900 }) };
const IDENTITY = { provider: 'google', subject: 'sub-1' } as const;
const POLICY: AgentSessionPolicy = { maxSeconds: 36_000, idleSeconds: 7_200 };
const START = new Date('2026-06-01T12:00:00.000Z');

describe('agent session use cases (ADR-0040)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let agents: InMemoryAgentRepository;
  let sessions: InMemoryAgentSessionRepository;
  let agentId: string;
  let sessionBudget: RateLimiter;
  let providers: InMemoryAgentIdentityProviderRepository;
  const tokens = new FakeSessionTokens();

  beforeEach(async () => {
    clock = new FakeClock(START);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    sessionBudget = new UnlimitedRateLimiter();
    providers = new InMemoryAgentIdentityProviderRepository();
    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(await providers.save(expectOk(AgentIdentityProvider.create({ slug: 'google', displayName: 'Google', issuer: 'https://accounts.google.com', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs', ssoUrl: 'https://accounts.google.com/sso' }, system))));
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity(IDENTITY, ctx));
    expectOk(await agents.save(agent));
    agentId = agent.id;
  });

  /** `null` is "not configured" (an omitted argument would take the default). */
  const open = (verifier: ExternalTokenVerifier = new StubVerifier(Ok(IDENTITY)), identityLimiter: RateLimiter = new UnlimitedRateLimiter(), tokenIssuer: AgentTokenIssuer | null = issuer) =>
    new OpenAgentSession(admissionOf({ verifier, agents, identityLimiter }), new AgentSessionOpener(tokenIssuer ?? undefined, sessions, tokens, contexts, POLICY));
  const refresh = (tokenIssuer: AgentTokenIssuer | null = issuer) => new RefreshAgentSession(agents, providers, tokenIssuer ?? undefined, sessions, tokens, contexts, sessionBudget, POLICY);
  const revoke = () => new RevokeAgentSession(sessions, tokens, contexts);
  const opened = async (tenantId: TenantId = TEST_TENANT_ID): Promise<OpenedAgentSession> => expectOk(await open().execute({ tenantId, subjectToken: 'provider-token' }));
  /**
   * The tenant of the request in the tests that follow it onto the recorded events: not the default one, so a use case that dropped the tenant of its command for the default
   * one would pass unnoticed otherwise.
   */
  const REQUEST_TENANT_ID = OTHER_TENANT_ID;
  const eventTypes = (): string[] => sessions.outbox.map((e) => e.type);
  const unauthenticated = (result: Result<unknown, DomainError>) => expectErr(result, AuthenticationFailedError);

  describe('OpenAgentSession', () => {
    it('opens a session for the active agent: an access token, a refresh token, and when the session ends at the latest', async () => {
      const result = await opened();
      expect(result).toEqual({ accessToken: `access-for-${agentId}@${TEST_TENANT_ID}`, expiresIn: 900, refreshToken: expect.stringMatching(/^tsr_[A-Za-z0-9_-]{43}$/), sessionExpiresAt: new Date(START.getTime() + 36_000_000) });
    });

    it('keeps only the hash of the refresh token and the identity that opened the session', async () => {
      const { refreshToken } = await opened();
      const [stored] = sessions.snapshots();
      expect(stored).toMatchObject({ agentId, provider: 'google', subject: 'sub-1', tokenHash: tokens.hashOf(refreshToken) });
      expect(JSON.stringify(stored)).not.toContain(refreshToken);
    });

    it('audits the start with ids and the provider, the agent as the actor in the tenant of the request, and nothing of the tokens or the subject', async () => {
      const { refreshToken } = await opened(REQUEST_TENANT_ID);
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
      expect(sessions.outbox[0]).toMatchObject({ aggregateType: 'AgentSession', tenantId: REQUEST_TENANT_ID, actor: { type: 'AGENT', id: agentId }, payload: { agentId, provider: 'google' } });
      expect(JSON.stringify(sessions.outbox)).not.toMatch(new RegExp(`sub-1|provider-token|access-for|${refreshToken}`));
    });

    it('opens one session per login: an agent may be signed in on several devices', async () => {
      await opened();
      await opened();
      expect(sessions.snapshots()).toHaveLength(2);
    });

    it('is disabled where no signing key is configured: providers are each organization\'s (ADR-0046)', async () => {
      expectErr(await open(new StubVerifier(Ok(IDENTITY)), new UnlimitedRateLimiter(), null).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), TokenExchangeDisabledError);
    });

    it('passes on the rejection of the verifier, a provider outage and the budget of the identity, opening nothing', async () => {
      const rejection = new AuthenticationFailedError('TOKEN_EXPIRED');
      expect(expectErr(await open(new StubVerifier(Err(rejection))).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError).reason).toBe('TOKEN_EXPIRED');
      expectErr(await open(new StubVerifier(Err(new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT')))).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), IdentityProviderUnavailableError);
      expectErr(await open(new StubVerifier(Ok(IDENTITY)), new BudgetRateLimiter(0, 42)).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
      expect(sessions.snapshots()).toEqual([]);
    });

    it('answers the generic error when no active agent holds the identity', async () => {
      const error = expectErr(await open(new StubVerifier(Ok({ provider: 'google', subject: 'nobody' }))).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
      expect(error.reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()).toEqual([]);
    });

    // F18 of the review: the identity was verified and an agent holds it, but the session cannot be made of it. That is a refusal of this login, never an exception (a 500).
    it.each([
      ['an agent id that is not a canonical uuid', { agentId: 'Agent-1', provider: 'google', subject: 'sub-1' }],
      ['a provider that is not a slug', { agentId: undefined, provider: 'Google Workspace', subject: 'sub-1' }],
    ])('refuses the login with the generic error, opening nothing and issuing no token, for %s', async (_label, identity) => {
      const issue = vi.fn((id: string, tenantId: TenantId) => issuer.issue(id, tenantId));
      const holder: AgentByIdentityQuery = { findActive: () => Promise.resolve(Some({ agentId: identity.agentId ?? agentId, tenantAdmin: false, memberships: [] })) };
      const useCase = new OpenAgentSession(admissionOf({ verifier: new StubVerifier(Ok({ provider: identity.provider, subject: identity.subject })), agents: holder }), new AgentSessionOpener({ issue }, sessions, tokens, contexts, POLICY));
      const error = expectErr(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
      expect(error.reason).toBe('INVALID_CLAIMS');
      expect(JSON.stringify(error)).not.toContain('sub-1');
      expect(sessions.snapshots()).toEqual([]);
      expect(issue).not.toHaveBeenCalled();
    });
  });

  describe('RefreshAgentSession', () => {
    it('rotates: a new access token and a new refresh token, and the session end does not move', async () => {
      const first = await opened();
      clock.advance({ minutes: 14 });
      const next = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(next).toEqual({ accessToken: `access-for-${agentId}@${TEST_TENANT_ID}`, expiresIn: 900, refreshToken: expect.stringMatching(/^tsr_/), sessionExpiresAt: first.sessionExpiresAt });
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(sessions.snapshots()[0]).toMatchObject({ tokenHash: tokens.hashOf(next.refreshToken), retiredHashes: [tokens.hashOf(first.refreshToken)] });
    });

    it('does not audit a refresh: only the start is in the trail', async () => {
      const first = await opened();
      const second = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      clock.advance({ minutes: 14 });
      expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: second.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it.each([['not shaped like a token', 'garbage'], ['shaped like one but unknown', `tsr_${'a'.repeat(43)}`]])('answers the generic error for a token that is %s, touching nothing', async (_, presented) => {
      await opened();
      const before = JSON.stringify(sessions.snapshots());
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: presented })).reason).toBe('SESSION_INVALID');
      expect(JSON.stringify(sessions.snapshots())).toBe(before);
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it('revokes the whole session when a retired token comes back after the grace window: reuse is theft', async () => {
      const first = await opened(REQUEST_TENANT_ID);
      const second = expectOk(await refresh().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: first.refreshToken }));
      clock.advance({ seconds: REFRESH_GRACE_SECONDS + 1 });
      expect(unauthenticated(await refresh().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
      expect(sessions.outbox.at(-1)).toMatchObject({ type: AGENT_SESSION_REVOKED, tenantId: REQUEST_TENANT_ID, actor: { type: 'SYSTEM' }, payload: { agentId, reason: 'REUSE_DETECTED' } });
      expect(unauthenticated(await refresh().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: second.refreshToken })).reason).toBe('SESSION_REVOKED'); // the thief and the owner are both out
    });

    // R4 revised (ADR-0040, second modification): the answer of a refresh can be lost (timeout, dropped connection, a crash of the BFF) and a slow original can finish after its retry.
    // The successor of a token is derived from a server secret, so repeating a refresh inside the grace window gives the SAME pair and changes nothing.
    describe('a refresh repeated with the token retired a moment ago', () => {
      it('is answered with the same refresh token (a fresh access token) and changes nothing in the session', async () => {
        const first = await opened();
        const lost = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })); // the answer never arrived
        const stored = JSON.stringify(sessions.snapshots());
        clock.advance({ seconds: REFRESH_GRACE_SECONDS });
        const retry = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        expect(retry.refreshToken).toBe(lost.refreshToken);
        expect(retry.accessToken).toBe(lost.accessToken);
        expect(retry.sessionExpiresAt).toEqual(lost.sessionExpiresAt);
        expect(JSON.stringify(sessions.snapshots())).toBe(stored); // no second rotation: nothing retired, the version did not move
        expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
        expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: retry.refreshToken })); // and that pair is the live one
      });

      it('can be repeated as often as needed inside the window: every answer is that same pair', async () => {
        const first = await opened();
        const pairs = [];
        for (let n = 0; n < 4; n += 1) pairs.push(expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).refreshToken);
        expect(new Set(pairs).size).toBe(1);
        expect(sessions.snapshots()[0]?.retiredHashes).toEqual([tokens.hashOf(first.refreshToken)]);
      });

      it('gives the successor derived from the token and the session, so the next one differs and the chain goes on', async () => {
        const first = await opened();
        const second = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        const third = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: second.refreshToken }));
        expect(new Set([first.refreshToken, second.refreshToken, third.refreshToken]).size).toBe(3);
        const { id } = sessions.snapshots()[0] as { id: string };
        expect(second.refreshToken).toBe(tokens.successorOf(id, tokens.hashOf(first.refreshToken) as string).plaintext);
      });

      it('survives the exact race of a slow original and its retry: the retry commits first, the original finds the version moved, re-reads and answers the same pair, without revoking', async () => {
        const first = await opened();
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const realSave = sessions.save.bind(sessions);
        let held = false;
        vi.spyOn(sessions, 'save').mockImplementation(async (session) => {
          if (!held) {
            held = true; // the slow original reaches its save first and waits
            await gate;
          }
          return realSave(session);
        });
        const original = refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken });
        await vi.waitFor(() => expect(held).toBe(true));
        const retry = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })); // the BFF timed out and repeated the call: this one commits (T0 -> T1)
        release();
        const slow = expectOk(await original); // its save lost the version race; it re-read, found T0 retired a moment ago, and re-derived T1
        expect(slow.refreshToken).toBe(retry.refreshToken);
        expect(sessions.snapshots()[0]).toMatchObject({ revokedAt: null, revokedReason: null, tokenHash: tokens.hashOf(retry.refreshToken), retiredHashes: [tokens.hashOf(first.refreshToken)] });
        expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]); // no REUSE_DETECTED revocation, no false theft audit
        expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: retry.refreshToken })); // the chain the BFF stored is the live one
      });

      it('gives every one of many simultaneous refreshes with the same token the same pair', async () => {
        const first = await opened();
        const results = await Promise.all(Array.from({ length: 8 }, () => refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })));
        expect(new Set(results.map((r) => expectOk(r).refreshToken)).size).toBe(1);
        expect(sessions.snapshots()[0]).toMatchObject({ revokedAt: null });
        expect(sessions.snapshots()[0]?.retiredHashes).toEqual([tokens.hashOf(first.refreshToken)]);
      });

      // The trade-off, stated: a holder of the token retired a moment ago is indistinguishable from its owner's retry for 30 seconds, and gets the pair the owner holds. Nothing forks:
      // there is one chain, and the first use of the successor by anyone is the next rotation, after which the older token is reuse.
      it('gives a holder of the just-retired token the very pair the owner holds, for the window only', async () => {
        const first = await opened();
        const owner = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        const thief = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        expect(thief.refreshToken).toBe(owner.refreshToken);
        clock.advance({ seconds: REFRESH_GRACE_SECONDS + 1 });
        expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('REUSE_DETECTED');
      });

      it('is not allowed for a token older than the one retired last, even inside the window: that is reuse', async () => {
        const first = await opened();
        const second = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: second.refreshToken }));
        expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('REUSE_DETECTED');
      });

      it('is not allowed after the window: that is reuse, and the whole session goes', async () => {
        const first = await opened();
        const second = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        clock.advance({ seconds: REFRESH_GRACE_SECONDS + 1 });
        expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: second.refreshToken })).reason).toBe('SESSION_REVOKED');
      });

      it('is still checked against the agent: a deactivated agent revokes the session instead of getting a pair', async () => {
        const first = await opened();
        expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        const agent = (await agents.findById(agentId)).unwrap();
        expectOk(agent.deactivate(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
        expectOk(await agents.save(agent));
        expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('AGENT_UNAVAILABLE');
      });

      it('is refused without revoking when the secret changed in between (the derived successor is no longer the stored one): only that in-flight retry is lost', async () => {
        const first = await opened();
        expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
        const rotatedSecret = new RefreshAgentSession(agents, providers, issuer, sessions, new FakeSessionTokens('another-secret'), contexts, sessionBudget, POLICY);
        expect(unauthenticated(await rotatedSecret.execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_INVALID');
        expect(sessions.snapshots()[0]?.revokedAt).toBeNull();
        expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
      });
    });

    it('expires after the idle time without a refresh, and after the absolute cap however recently it was refreshed', async () => {
      const first = await opened();
      clock.advance({ seconds: 7_200 });
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_EXPIRED');

      let current = (await opened()).refreshToken;
      for (let n = 0; n < 10; n += 1) {
        clock.advance({ minutes: 59 });
        current = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: current })).refreshToken;
      }
      clock.advance({ minutes: 59 }); // 11 * 59 min > 10 h from the opening
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: current })).reason).toBe('SESSION_EXPIRED');
    });

    it('records nothing when a session expires: it is a state, not an event', async () => {
      const first = await opened();
      clock.advance({ seconds: 7_200 });
      await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken });
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it('revokes the session and refuses when the agent was deactivated', async () => {
      const first = await opened(REQUEST_TENANT_ID);
      const agent = (await agents.findById(agentId)).unwrap();
      expectOk(agent.deactivate(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
      expectOk(await agents.save(agent));
      expect(unauthenticated(await refresh().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'AGENT_UNAVAILABLE' });
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
      expect(sessions.outbox.at(-1)).toMatchObject({ tenantId: REQUEST_TENANT_ID, actor: { type: 'SYSTEM' } });
    });

    it('revokes the session and refuses when the agent no longer holds the identity that opened it', async () => {
      const first = await opened();
      const agent = (await agents.findById(agentId)).unwrap();
      expectOk(agent.unlinkIdentity(IDENTITY, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
      expectOk(await agents.save(agent));
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()[0]?.revokedAt).not.toBeNull();
    });

    // ADR-0046 §12, modifying ADR-0040 §5: every refresh also checks that the provider the session was opened through is still enabled.
    it.each<[string, (provider: AgentIdentityProvider, ctx: DomainContext) => void]>([
      ['disabled', (provider, ctx) => void expectOk(provider.disable(ctx))],
      ['deleted', (provider, ctx) => void expectOk(provider.delete(ctx))],
    ])('revokes the session and refuses when the provider it was opened through was %s', async (_, change) => {
      const first = await opened();
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const provider = (await providers.findBySlug('google')).unwrap();
      change(provider, ctx);
      expectOk(await providers.save(provider));
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('PROVIDER_DISABLED');
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'PROVIDER_DISABLED' });
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });

    it('revokes the session and refuses when its provider no longer exists in the organization', async () => {
      const first = await opened();
      providers = new InMemoryAgentIdentityProviderRepository();
      expect(unauthenticated(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('PROVIDER_DISABLED');
    });

    it('asks the agents again on every refresh, so the roles of the new access token are the current ones', async () => {
      const first = await opened();
      const spy = vi.spyOn(agents, 'findActive');
      expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(spy).toHaveBeenCalledWith('google', 'sub-1');
    });

    it('is bound to the budget of the session: past it, a RateLimitedError with the seconds to wait', async () => {
      sessionBudget = new BudgetRateLimiter(1, 42);
      let current = (await opened()).refreshToken;
      current = expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: current })).refreshToken;
      const error = expectErr(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: current }), RateLimitedError);
      expect(error.retryAfterSeconds).toBe(42);
    });

    it('is disabled where no signing key is configured', async () => {
      const first = await opened();
      expectErr(await refresh(null).execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }), TokenExchangeDisabledError);
    });
  });

  describe('RevokeAgentSession', () => {
    it('revokes the session of the current token: the agent as the actor in the tenant of the request, and the token is refused afterwards', async () => {
      const first = await opened(REQUEST_TENANT_ID);
      expectOk(await revoke().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'LOGOUT' });
      expect(sessions.outbox.at(-1)).toMatchObject({ type: AGENT_SESSION_REVOKED, tenantId: REQUEST_TENANT_ID, actor: { type: 'AGENT', id: agentId }, payload: { agentId, reason: 'LOGOUT' } });
      expect(unauthenticated(await refresh().execute({ tenantId: REQUEST_TENANT_ID, refreshToken: first.refreshToken })).reason).toBe('SESSION_REVOKED');
    });

    it('also revokes by a retired token, the one a BFF that lost the last answer still holds', async () => {
      const first = await opened();
      expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'LOGOUT' });
    });

    it('answers Ok for a token that is unknown or not shaped like one, and records nothing', async () => {
      await opened();
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: 'garbage' }));
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: `tsr_${'a'.repeat(43)}` }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    // F19 of the review: expiry is a state, not an event. A logout with the token of a session that ran out of time (idle or absolute) answers Ok and records nothing.
    it.each([
      ['idle time', POLICY.idleSeconds + 1],
      ['absolute limit', POLICY.maxSeconds + 1],
    ])('answers Ok and records nothing for a session that is over by its %s, and does not mark it revoked', async (_label, seconds) => {
      const first = await opened();
      clock.advance({ seconds });
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
      expect(sessions.snapshots()[0]).toMatchObject({ revokedAt: null, revokedReason: null });
    });

    it('still revokes a session that is about to expire', async () => {
      const first = await opened();
      clock.advance({ seconds: POLICY.idleSeconds - 1 });
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });

    it('is idempotent: a second logout records nothing', async () => {
      const first = await opened();
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });
  });

  // ADR-0102 §3.2: the bridge manages the display name; its hand-off may carry one (`name`, optional in the contract).
  describe('the name of a sign-in through the bridge', () => {
    const openWithName = (name: string | undefined) => {
      const verifier = new StubVerifier(Ok({ ...IDENTITY, ...(name === undefined ? {} : { name }) }));
      const sync = new SyncAgentDisplayName(agents, new InMemoryUnitOfWork(), contexts, new FakeAppLogger());
      return new OpenAgentSession(admissionOf({ verifier, agents }), new AgentSessionOpener(issuer, sessions, tokens, contexts, POLICY, sync)).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' });
    };
    const nameOf = async (): Promise<string> => (await agents.findById(agentId)).unwrap().toSnapshot().displayName;

    it('takes the name the hand-off carries, recording the provider without the name', async () => {
      expectOk(await openWithName('Ada Lovelace'));
      expect(await nameOf()).toBe('Ada Lovelace');
      expect(agents.outbox.filter((event) => event.type === AGENT_RENAMED).map((event) => event.payload)).toEqual([{ agentId, provider: 'google' }]);
    });

    it('keeps the name when the hand-off carries none', async () => {
      expectOk(await openWithName(undefined));
      expect(await nameOf()).toBe('Ada');
    });
  });

  // ADR-0102 §4.2: a session opened with an identity is its sign-in; a refresh renews a session, it signs nobody in.
  describe('the last sign-in of each identity', () => {
    let signIns: InMemoryAgentSignIns;
    let logger: FakeAppLogger;
    beforeEach(() => {
      signIns = new InMemoryAgentSignIns();
      logger = new FakeAppLogger();
    });
    const recordingOpen = (verifier: ExternalTokenVerifier = new StubVerifier(Ok(IDENTITY))) =>
      new OpenAgentSession(admissionOf({ verifier, agents }), new AgentSessionOpener(issuer, sessions, tokens, contexts, POLICY, undefined, { signIns, logger }));

    it('notes the instant a session is opened through the bridge, for the identity that opened it', async () => {
      clock.advance({ seconds: 90 });
      expectOk(await recordingOpen().execute({ tenantId: TEST_TENANT_ID, subjectToken: 'provider-token' }));
      expect(await signIns.of(agentId)).toEqual([{ ...IDENTITY, at: new Date(START.getTime() + 90_000) }]);
    });

    it('keeps the instant through a refresh of the session', async () => {
      const { refreshToken } = expectOk(await recordingOpen().execute({ tenantId: TEST_TENANT_ID, subjectToken: 'provider-token' }));
      clock.advance({ seconds: 600 });
      expectOk(await refresh().execute({ tenantId: TEST_TENANT_ID, refreshToken })); // the refresh has no way to the notes: it renews, it signs nobody in
      expect(await signIns.of(agentId)).toEqual([{ ...IDENTITY, at: START }]);
    });

    it('notes nothing for a sign-in that is refused', async () => {
      unauthenticated(await recordingOpen(new StubVerifier(Ok({ provider: 'google', subject: 'nobody-holds-it' }))).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expect(await signIns.of(agentId)).toEqual([]);
    });

    it('opens the session when the note cannot be written, and says so with ids only', async () => {
      signIns.failRecords = true;
      const opened = expectOk(await recordingOpen().execute({ tenantId: TEST_TENANT_ID, subjectToken: 'provider-token' }));
      expect(opened.accessToken).toBe(`access-for-${agentId}@${TEST_TENANT_ID}`);
      expect(sessions.snapshots()).toHaveLength(1);
      expect(logger.warnings).toEqual([{ event: 'agent_sign_in_not_recorded', fields: { agentId, provider: 'google' } }]);
      expect(JSON.stringify(logger.lines())).not.toContain(IDENTITY.subject);
    });
  });

  // ADR-0102 §4, §2.7: what a request of the panel signed in with, for the controllers that unlink an identity or take the provider's photo.
  describe('GetCurrentSessionIdentity', () => {
    const actorOf = (id: string): AgentActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id, tenantAdmin: false, memberships: [], teamIds: [] });
    const query = () => new GetCurrentSessionIdentity(sessions, clock);
    const openedSession = async (): Promise<string> => {
      await opened();
      return sessions.snapshots()[0]?.id ?? '';
    };

    it('answers the provider and subject the session was opened with, for its own agent', async () => {
      const sessionId = await openedSession();
      expect((await query().execute({ actor: actorOf(agentId), sessionId })).unwrap()).toEqual({ provider: 'google', subject: 'sub-1' });
    });

    it('names the session in the access token of the opening and of every refresh', async () => {
      const issue = vi.fn((id: string, tenantId: TenantId, sessionId?: string) => issuer.issue(id, tenantId, sessionId));
      const { refreshToken } = expectOk(await open(undefined, undefined, { issue }).execute({ tenantId: TEST_TENANT_ID, subjectToken: 'provider-token' }));
      expectOk(await refresh({ issue }).execute({ refreshToken, tenantId: TEST_TENANT_ID }));
      const sessionId = sessions.snapshots()[0]?.id;
      expect(issue.mock.calls.map((call) => call[2])).toEqual([sessionId, sessionId]);
    });

    it.each([
      ['another agent', (sessionId: string) => ({ actor: actorOf('00000000-0000-7000-8000-00000000ffff'), sessionId })],
      ['an unknown session', () => ({ actor: actorOf(agentId), sessionId: '00000000-0000-7000-8000-00000000eeee' })],
      ['a value that is not an id', () => ({ actor: actorOf(agentId), sessionId: 'nope' })],
    ])('answers nothing for %s', async (_, input) => {
      const sessionId = await openedSession();
      expect((await query().execute(input(sessionId))).isNone()).toBe(true);
    });

    it('answers nothing once the session has expired', async () => {
      const sessionId = await openedSession();
      clock.advance({ seconds: POLICY.idleSeconds });
      expect((await query().execute({ actor: actorOf(agentId), sessionId })).isNone()).toBe(true);
    });

    it('answers nothing once the session was revoked, while it would not have expired yet', async () => {
      const { refreshToken } = await opened();
      const sessionId = sessions.snapshots()[0]?.id ?? '';
      expect((await query().execute({ actor: actorOf(agentId), sessionId })).isSome()).toBe(true);
      expectOk(await revoke().execute({ tenantId: TEST_TENANT_ID, refreshToken }));
      expect((await query().execute({ actor: actorOf(agentId), sessionId })).isNone()).toBe(true);
    });
  });
});
