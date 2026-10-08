import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetRateLimiter, UnlimitedRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { Some } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import type { AgentByIdentityQuery } from '../ports/agent-by-identity.query.js';
import { AGENT_SESSION_REVOKED, AGENT_SESSION_STARTED, REFRESH_GRACE_SECONDS } from '../../domain/agent-session.js';
import type { AgentSessionPolicy } from '../../domain/agent-session.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError, TokenExchangeDisabledError } from '../../domain/identity.errors.js';
import { OpenAgentSession } from '../open-agent-session.js';
import type { OpenedAgentSession } from '../open-agent-session.js';
import type { AgentTokenIssuer, ExternalIdentity, ExternalTokenVerifier } from '../ports/agent-tokens.js';
import { RefreshAgentSession } from '../refresh-agent-session.js';
import { RevokeAgentSession } from '../revoke-agent-session.js';

class StubVerifier implements ExternalTokenVerifier {
  constructor(private outcome: Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>) {}
  verify(): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    return Promise.resolve(this.outcome);
  }
}
const issuer: AgentTokenIssuer = { issue: (agentId) => Promise.resolve({ accessToken: `access-for-${agentId}`, expiresIn: 900 }) };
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
  const tokens = new FakeSessionTokens();

  beforeEach(async () => {
    clock = new FakeClock(START);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    sessionBudget = new UnlimitedRateLimiter();
    const ctx = contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity(IDENTITY, ctx));
    expectOk(await agents.save(agent));
    agentId = agent.id;
  });

  /** `null` is "not configured" (an omitted argument would take the default). */
  const open = (verifier: ExternalTokenVerifier | null = new StubVerifier(Ok(IDENTITY)), identityLimiter: RateLimiter = new UnlimitedRateLimiter(), tokenIssuer: AgentTokenIssuer | null = issuer) =>
    new OpenAgentSession(verifier ?? undefined, agents, tokenIssuer ?? undefined, sessions, tokens, contexts, identityLimiter, POLICY);
  const refresh = (tokenIssuer: AgentTokenIssuer | null = issuer) => new RefreshAgentSession(agents, tokenIssuer ?? undefined, sessions, tokens, contexts, sessionBudget, POLICY);
  const revoke = () => new RevokeAgentSession(sessions, tokens, contexts);
  const opened = async (): Promise<OpenedAgentSession> => expectOk(await open().execute({ subjectToken: 'provider-token' }));
  const eventTypes = (): string[] => sessions.outbox.map((e) => e.type);
  const unauthenticated = (result: Result<unknown, DomainError>) => expectErr(result, AuthenticationFailedError);

  describe('OpenAgentSession', () => {
    it('opens a session for the active agent: an access token, a refresh token, and when the session ends at the latest', async () => {
      const result = await opened();
      expect(result).toEqual({ accessToken: `access-for-${agentId}`, expiresIn: 900, refreshToken: expect.stringMatching(/^tsr_[A-Za-z0-9_-]{43}$/), sessionExpiresAt: new Date(START.getTime() + 36_000_000) });
    });

    it('keeps only the hash of the refresh token and the identity that opened the session', async () => {
      const { refreshToken } = await opened();
      const [stored] = sessions.snapshots();
      expect(stored).toMatchObject({ agentId, provider: 'google', subject: 'sub-1', tokenHash: tokens.hashOf(refreshToken) });
      expect(JSON.stringify(stored)).not.toContain(refreshToken);
    });

    it('audits the start with ids and the provider, the agent as the actor, and nothing of the tokens or the subject', async () => {
      const { refreshToken } = await opened();
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
      expect(sessions.outbox[0]).toMatchObject({ aggregateType: 'AgentSession', actor: { type: 'AGENT', id: agentId }, payload: { agentId, provider: 'google' } });
      expect(JSON.stringify(sessions.outbox)).not.toMatch(new RegExp(`sub-1|provider-token|access-for|${refreshToken}`));
    });

    it('opens one session per login: an agent may be signed in on several devices', async () => {
      await opened();
      await opened();
      expect(sessions.snapshots()).toHaveLength(2);
    });

    it('is disabled where no provider or signing key is configured', async () => {
      expectErr(await open(null).execute({ subjectToken: 't' }), TokenExchangeDisabledError);
      expectErr(await open(new StubVerifier(Ok(IDENTITY)), new UnlimitedRateLimiter(), null).execute({ subjectToken: 't' }), TokenExchangeDisabledError);
    });

    it('passes on the rejection of the verifier, a provider outage and the budget of the identity, opening nothing', async () => {
      const rejection = new AuthenticationFailedError('TOKEN_EXPIRED');
      expect(expectErr(await open(new StubVerifier(Err(rejection))).execute({ subjectToken: 't' }), AuthenticationFailedError).reason).toBe('TOKEN_EXPIRED');
      expectErr(await open(new StubVerifier(Err(new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT')))).execute({ subjectToken: 't' }), IdentityProviderUnavailableError);
      expectErr(await open(new StubVerifier(Ok(IDENTITY)), new BudgetRateLimiter(0, 42)).execute({ subjectToken: 't' }), RateLimitedError);
      expect(sessions.snapshots()).toEqual([]);
    });

    it('answers the generic error when no active agent holds the identity', async () => {
      const error = expectErr(await open(new StubVerifier(Ok({ provider: 'google', subject: 'nobody' }))).execute({ subjectToken: 't' }), AuthenticationFailedError);
      expect(error.reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()).toEqual([]);
    });

    // F18 of the review: the identity was verified and an agent holds it, but the session cannot be made of it. That is a refusal of this login, never an exception (a 500).
    it.each([
      ['an agent id that is not a canonical uuid', { agentId: 'Agent-1', provider: 'google', subject: 'sub-1' }],
      ['a provider that is not a slug', { agentId: undefined, provider: 'Google Workspace', subject: 'sub-1' }],
    ])('refuses the login with the generic error, opening nothing and issuing no token, for %s', async (_label, identity) => {
      const issue = vi.fn((id: string) => issuer.issue(id));
      const holder: AgentByIdentityQuery = { findActive: () => Promise.resolve(Some({ agentId: identity.agentId ?? agentId, platformAdmin: false, memberships: [] })) };
      const useCase = new OpenAgentSession(new StubVerifier(Ok({ provider: identity.provider, subject: identity.subject })), holder, { issue }, sessions, tokens, contexts, new UnlimitedRateLimiter(), POLICY);
      const error = expectErr(await useCase.execute({ subjectToken: 't' }), AuthenticationFailedError);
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
      const next = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
      expect(next).toEqual({ accessToken: `access-for-${agentId}`, expiresIn: 900, refreshToken: expect.stringMatching(/^tsr_/), sessionExpiresAt: first.sessionExpiresAt });
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(sessions.snapshots()[0]).toMatchObject({ tokenHash: tokens.hashOf(next.refreshToken), retiredHashes: [tokens.hashOf(first.refreshToken)] });
    });

    it('does not audit a refresh: only the start is in the trail', async () => {
      const first = await opened();
      const second = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
      clock.advance({ minutes: 14 });
      expectOk(await refresh().execute({ refreshToken: second.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it.each([['not shaped like a token', 'garbage'], ['shaped like one but unknown', `tsr_${'a'.repeat(43)}`]])('answers the generic error for a token that is %s, touching nothing', async (_, presented) => {
      await opened();
      const before = JSON.stringify(sessions.snapshots());
      expect(unauthenticated(await refresh().execute({ refreshToken: presented })).reason).toBe('SESSION_INVALID');
      expect(JSON.stringify(sessions.snapshots())).toBe(before);
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it('revokes the whole session when a retired token comes back after the grace window: reuse is theft', async () => {
      const first = await opened();
      const second = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
      clock.advance({ seconds: REFRESH_GRACE_SECONDS + 1 });
      expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
      expect(sessions.outbox.at(-1)).toMatchObject({ type: AGENT_SESSION_REVOKED, actor: { type: 'SYSTEM' }, payload: { agentId, reason: 'REUSE_DETECTED' } });
      expect(unauthenticated(await refresh().execute({ refreshToken: second.refreshToken })).reason).toBe('SESSION_REVOKED'); // the thief and the owner are both out
    });

    // R4 (amends ADR-0040): the answer of a refresh can be lost (timeout, dropped connection, a crash of the BFF). The caller still holds the token it used and retries it.
    describe('a refresh retried with the token retired a moment ago', () => {
      it('is accepted inside the grace window: a fresh pair, and the session goes on', async () => {
        const first = await opened();
        const lost = expectOk(await refresh().execute({ refreshToken: first.refreshToken })); // the answer never arrived
        clock.advance({ seconds: REFRESH_GRACE_SECONDS });
        const retry = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        expect(retry.refreshToken).not.toBe(first.refreshToken);
        expect(retry.refreshToken).not.toBe(lost.refreshToken);
        expect(sessions.snapshots()[0]).toMatchObject({ revokedAt: null, tokenHash: tokens.hashOf(retry.refreshToken) });
        expect(sessions.snapshots()[0]?.retiredHashes).toEqual([tokens.hashOf(first.refreshToken), tokens.hashOf(lost.refreshToken)]);
        expectOk(await refresh().execute({ refreshToken: retry.refreshToken }));
        expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]); // nothing of it is audited
      });

      it('makes the successor that nobody received unusable: using it is reuse and revokes the session', async () => {
        const first = await opened();
        const lost = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        const retry = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        expect(unauthenticated(await refresh().execute({ refreshToken: lost.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
        expect(unauthenticated(await refresh().execute({ refreshToken: retry.refreshToken })).reason).toBe('SESSION_REVOKED');
      });

      it('is accepted once: the same token a third time is reuse', async () => {
        const first = await opened();
        expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('REUSE_DETECTED');
      });

      it('is not accepted for a token older than the one retired last, even inside the window', async () => {
        const first = await opened();
        const second = expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        expectOk(await refresh().execute({ refreshToken: second.refreshToken }));
        expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('REUSE_DETECTED');
      });

      it('is still checked against the agent: a deactivated agent revokes the session instead of getting a pair', async () => {
        const first = await opened();
        expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        const agent = (await agents.findById(agentId)).unwrap();
        expectOk(agent.deactivate(contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } })));
        expectOk(await agents.save(agent));
        expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
        expect(sessions.snapshots()[0]?.revokedReason).toBe('AGENT_UNAVAILABLE');
      });

      it('is not accepted after the window: that is reuse', async () => {
        const first = await opened();
        expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
        clock.advance({ seconds: REFRESH_GRACE_SECONDS + 1 });
        expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_REUSED');
      });
    });

    it('lets two simultaneous refreshes with the same token both succeed, and only the later pair stays current', async () => {
      const first = await opened();
      const [a, b] = await Promise.all([refresh().execute({ refreshToken: first.refreshToken }), refresh().execute({ refreshToken: first.refreshToken })]);
      const [pairA, pairB] = [expectOk(a), expectOk(b)];
      expect(pairA.refreshToken).not.toBe(pairB.refreshToken);
      const current = sessions.snapshots()[0]?.tokenHash;
      expect([tokens.hashOf(pairA.refreshToken), tokens.hashOf(pairB.refreshToken)]).toContain(current);
      expect(sessions.snapshots()[0]?.revokedAt).toBeNull();
      const live = tokens.hashOf(pairA.refreshToken) === current ? pairA : pairB;
      expectOk(await refresh().execute({ refreshToken: live.refreshToken }));
    });

    it('expires after the idle time without a refresh, and after the absolute cap however recently it was refreshed', async () => {
      const first = await opened();
      clock.advance({ seconds: 7_200 });
      expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_EXPIRED');

      let current = (await opened()).refreshToken;
      for (let n = 0; n < 10; n += 1) {
        clock.advance({ minutes: 59 });
        current = expectOk(await refresh().execute({ refreshToken: current })).refreshToken;
      }
      clock.advance({ minutes: 59 }); // 11 * 59 min > 10 h from the opening
      expect(unauthenticated(await refresh().execute({ refreshToken: current })).reason).toBe('SESSION_EXPIRED');
    });

    it('records nothing when a session expires: it is a state, not an event', async () => {
      const first = await opened();
      clock.advance({ seconds: 7_200 });
      await refresh().execute({ refreshToken: first.refreshToken });
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    it('revokes the session and refuses when the agent was deactivated', async () => {
      const first = await opened();
      const agent = (await agents.findById(agentId)).unwrap();
      expectOk(agent.deactivate(contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } })));
      expectOk(await agents.save(agent));
      expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'AGENT_UNAVAILABLE' });
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });

    it('revokes the session and refuses when the agent no longer holds the identity that opened it', async () => {
      const first = await opened();
      const agent = (await agents.findById(agentId)).unwrap();
      expectOk(agent.unlinkIdentity(IDENTITY, contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } })));
      expectOk(await agents.save(agent));
      expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('AGENT_UNAVAILABLE');
      expect(sessions.snapshots()[0]?.revokedAt).not.toBeNull();
    });

    it('asks the agents again on every refresh, so the roles of the new access token are the current ones', async () => {
      const first = await opened();
      const spy = vi.spyOn(agents, 'findActive');
      expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
      expect(spy).toHaveBeenCalledWith('google', 'sub-1');
    });

    it('is bound to the budget of the session: past it, a RateLimitedError with the seconds to wait', async () => {
      sessionBudget = new BudgetRateLimiter(1, 42);
      let current = (await opened()).refreshToken;
      current = expectOk(await refresh().execute({ refreshToken: current })).refreshToken;
      const error = expectErr(await refresh().execute({ refreshToken: current }), RateLimitedError);
      expect(error.retryAfterSeconds).toBe(42);
    });

    it('is disabled where no signing key is configured', async () => {
      const first = await opened();
      expectErr(await refresh(null).execute({ refreshToken: first.refreshToken }), TokenExchangeDisabledError);
    });
  });

  describe('RevokeAgentSession', () => {
    it('revokes the session of the current token: the agent as the actor, and the token is refused afterwards', async () => {
      const first = await opened();
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'LOGOUT' });
      expect(sessions.outbox.at(-1)).toMatchObject({ type: AGENT_SESSION_REVOKED, actor: { type: 'AGENT', id: agentId }, payload: { agentId, reason: 'LOGOUT' } });
      expect(unauthenticated(await refresh().execute({ refreshToken: first.refreshToken })).reason).toBe('SESSION_REVOKED');
    });

    it('also revokes by a retired token, the one a BFF that lost the last answer still holds', async () => {
      const first = await opened();
      expectOk(await refresh().execute({ refreshToken: first.refreshToken }));
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expect(sessions.snapshots()[0]).toMatchObject({ revokedReason: 'LOGOUT' });
    });

    it('answers Ok for a token that is unknown or not shaped like one, and records nothing', async () => {
      await opened();
      expectOk(await revoke().execute({ refreshToken: 'garbage' }));
      expectOk(await revoke().execute({ refreshToken: `tsr_${'a'.repeat(43)}` }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
    });

    // F19 of the review: expiry is a state, not an event. A logout with the token of a session that ran out of time (idle or absolute) answers Ok and records nothing.
    it.each([
      ['idle time', POLICY.idleSeconds + 1],
      ['absolute limit', POLICY.maxSeconds + 1],
    ])('answers Ok and records nothing for a session that is over by its %s, and does not mark it revoked', async (_label, seconds) => {
      const first = await opened();
      clock.advance({ seconds });
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED]);
      expect(sessions.snapshots()[0]).toMatchObject({ revokedAt: null, revokedReason: null });
    });

    it('still revokes a session that is about to expire', async () => {
      const first = await opened();
      clock.advance({ seconds: POLICY.idleSeconds - 1 });
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });

    it('is idempotent: a second logout records nothing', async () => {
      const first = await opened();
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expectOk(await revoke().execute({ refreshToken: first.refreshToken }));
      expect(eventTypes()).toEqual([AGENT_SESSION_STARTED, AGENT_SESSION_REVOKED]);
    });
  });
});
