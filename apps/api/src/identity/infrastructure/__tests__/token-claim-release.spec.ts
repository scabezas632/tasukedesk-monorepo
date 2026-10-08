import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUsedTokenStore } from '../../../../test/in-memory/in-memory-used-token.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import type { AgentSessionRepository } from '../../domain/agent-session.repository.js';
import { AuthenticationFailedError, RateLimitedError } from '../../domain/identity.errors.js';
import { ExchangeAgentToken } from '../../application/exchange-agent-token.js';
import { OpenAgentSession } from '../../application/open-agent-session.js';
import type { AgentTokenIssuer } from '../../application/ports/agent-tokens.js';
import { JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';

const ISSUER = 'https://accounts.example.test';
const PROVIDER = { name: 'bridge', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' } as const;
const issuer: AgentTokenIssuer = { issue: (agentId) => Promise.resolve({ accessToken: `access-for-${agentId}`, expiresIn: 900 }) };

/** F43: a provider token is single use, but a login that fails for a reason that is not the token's must not burn it. The real verifier and the real store, the login use cases around them. */
describe('the single-use claim of a provider token when the login fails afterwards', () => {
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const nowSeconds = Math.floor(clock.now().getTime() / 1000);
  let privateKey: CryptoKey;
  let verifier: JoseExternalTokenVerifier;
  let used: InMemoryUsedTokenStore;
  let agents: InMemoryAgentRepository;
  let sessions: InMemoryAgentSessionRepository;
  let limiter: BudgetRateLimiter;
  let recorder: InMemoryEventRecorder;
  const tokens = new FakeSessionTokens();

  let keys: ReturnType<typeof createLocalJWKSet>;

  beforeAll(async () => {
    const pair = await generateKeyPair('ES256');
    privateKey = pair.privateKey;
    keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'ES256', use: 'sig' }] });
  });

  beforeEach(async () => {
    used = new InMemoryUsedTokenStore(() => clock.now());
    verifier = new JoseExternalTokenVerifier([PROVIDER], clock, used, () => keys);
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    recorder = new InMemoryEventRecorder();
    limiter = new BudgetRateLimiter(1, 30);
    const ctx = contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'bridge', subject: 'sub-1' }, ctx));
    expectOk(await agents.save(agent));
  });

  const providerToken = (): Promise<string> =>
    new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: 'sub-1', jti: randomUUID(), iat: nowSeconds, exp: nowSeconds + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).sign(privateKey);
  const open = (repository: AgentSessionRepository = sessions, tokenIssuer: AgentTokenIssuer = issuer) =>
    new OpenAgentSession(verifier, agents, tokenIssuer, repository, tokens, contexts, limiter, { maxSeconds: 36_000, idleSeconds: 7_200 });
  const exchange = (tokenIssuer: AgentTokenIssuer = issuer) => new ExchangeAgentToken(verifier, agents, tokenIssuer, recorder, contexts, limiter);

  it('lets the same token log in again after the budget of the identity refused it (429)', async () => {
    const jwt = await providerToken();
    expectOk(await open().execute({ subjectToken: await providerToken() })); // spends the whole budget of the identity
    expectErr(await open().execute({ subjectToken: jwt }), RateLimitedError);
    limiter.reset();
    expectOk(await open().execute({ subjectToken: jwt }));
  });

  it('lets the same token exchange again after the budget refused it', async () => {
    const jwt = await providerToken();
    expectOk(await exchange().execute({ subjectToken: await providerToken() }));
    expectErr(await exchange().execute({ subjectToken: jwt }), RateLimitedError);
    limiter.reset();
    expectOk(await exchange().execute({ subjectToken: jwt }));
  });

  it('lets the same token retry after the session could not be written (a thrown fault)', async () => {
    const jwt = await providerToken();
    const failing: AgentSessionRepository = { findByTokenHash: (h) => sessions.findByTokenHash(h), findActiveByAgent: (id) => sessions.findActiveByAgent(id), save: () => Promise.reject(new Error('the primary is down')) };
    await expect(open(failing).execute({ subjectToken: jwt })).rejects.toThrow('the primary is down');
    limiter.reset();
    expectOk(await open().execute({ subjectToken: jwt }));
  });

  it('lets the same token retry after the token issuer or the audit write failed', async () => {
    const jwt = await providerToken();
    const broken: AgentTokenIssuer = { issue: () => Promise.reject(new Error('the signing key is unavailable')) };
    await expect(open(sessions, broken).execute({ subjectToken: jwt })).rejects.toThrow('the signing key');
    limiter.reset();
    await expect(exchange(broken).execute({ subjectToken: jwt })).rejects.toThrow('the signing key');
    limiter.reset();
    expectOk(await exchange().execute({ subjectToken: jwt }));
  });

  it('still burns the token of a login that succeeded, and a replay is refused', async () => {
    const jwt = await providerToken();
    expectOk(await open().execute({ subjectToken: jwt }));
    limiter.reset();
    expect(expectErr(await open().execute({ subjectToken: jwt }), AuthenticationFailedError).reason).toBe('TOKEN_REPLAYED');
  });

  it('keeps exactly one winner when the same token is presented concurrently', async () => {
    const jwt = await providerToken();
    const wide = new BudgetRateLimiter(100);
    const useCase = new OpenAgentSession(verifier, agents, issuer, sessions, tokens, contexts, wide, { maxSeconds: 36_000, idleSeconds: 7_200 });
    const results = await Promise.all(Array.from({ length: 12 }, () => useCase.execute({ subjectToken: jwt })));
    expect(results.filter((r) => r.isOk())).toHaveLength(1);
    expect(sessions.snapshots()).toHaveLength(1);
  });
});
