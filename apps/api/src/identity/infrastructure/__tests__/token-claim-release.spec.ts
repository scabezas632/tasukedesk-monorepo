import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeSessionTokens } from '../../../../test/fakes/fake-session-tokens.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import type { UsedTokenStore } from '../../application/ports/used-token.store.js';
import { InMemoryUsedTokenStore } from '../../../../test/in-memory/in-memory-used-token.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import type { AgentSessionRepository } from '../../domain/agent-session.repository.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { AuthenticationFailedError, RateLimitedError } from '../../domain/identity.errors.js';
import { ExchangeAgentToken } from '../../application/exchange-agent-token.js';
import { AgentSessionOpener } from '../../application/agent-session-opener.js';
import { OpenAgentSession } from '../../application/open-agent-session.js';
import type { AgentTokenIssuer } from '../../application/ports/agent-tokens.js';
import { JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { admissionOf, enabledProviders } from '../../../../test/support/admission.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';

const ISSUER = 'https://accounts.example.test';
/** The enabled providers of the organization of the sign-in. */
const PROVIDERS = enabledProviders({ slug: 'bridge', issuer: ISSUER });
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
    verifier = new JoseExternalTokenVerifier(clock, used, () => keys);
    agents = new InMemoryAgentRepository();
    sessions = new InMemoryAgentSessionRepository();
    recorder = new InMemoryEventRecorder();
    limiter = new BudgetRateLimiter(1, 30);
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'bridge', subject: 'sub-1' }, ctx));
    expectOk(await agents.save(agent));
  });

  const providerToken = (): Promise<string> =>
    new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: 'sub-1', jti: randomUUID(), iat: nowSeconds, exp: nowSeconds + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).sign(privateKey);
  const open = (repository: AgentSessionRepository = sessions, tokenIssuer: AgentTokenIssuer = issuer) =>
    new OpenAgentSession(admitting(verifier), new AgentSessionOpener(tokenIssuer, repository, tokens, contexts, { maxSeconds: 36_000, idleSeconds: 7_200 }));
  const exchange = (tokenIssuer: AgentTokenIssuer = issuer) => new ExchangeAgentToken(admitting(verifier), tokenIssuer, recorder, contexts);
  const admitting = (with_: JoseExternalTokenVerifier, logger?: AppLogger, identityLimiter: RateLimiter = limiter) =>
    admissionOf({ verifier: with_, agents, providers: PROVIDERS, identityLimiter, ...(logger !== undefined && { logger }) });

  it('says in the log when the claim could not be given back on the exchange too, with the same constant event and the provider only', async () => {
    const jwt = await providerToken();
    const logger = new FakeAppLogger();
    const stuck: UsedTokenStore = { claim: (t, e) => used.claim(t, e), release: () => Promise.reject(new Error('the store cannot answer')) };
    const stuckVerifier = new JoseExternalTokenVerifier(clock, stuck, () => keys);
    const useCase = new ExchangeAgentToken(admitting(stuckVerifier, logger), issuer, recorder, contexts);
    expectOk(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: await providerToken() })); // spends the budget
    expectErr(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), RateLimitedError);
    expect(logger.warnings).toEqual([{ event: 'token_claim_release_failed', fields: { provider: 'bridge' } }]);
    expect(JSON.stringify(logger.warnings)).not.toContain('sub-1');
  });

  it('lets the same token log in again after the budget of the identity refused it (429)', async () => {
    const jwt = await providerToken();
    expectOk(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: await providerToken() })); // spends the whole budget of the identity
    expectErr(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), RateLimitedError);
    limiter.reset();
    expectOk(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }));
  });

  it('lets the same token exchange again after the budget refused it', async () => {
    const jwt = await providerToken();
    expectOk(await exchange().execute({ tenantId: TEST_TENANT_ID, subjectToken: await providerToken() }));
    expectErr(await exchange().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), RateLimitedError);
    limiter.reset();
    expectOk(await exchange().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }));
  });

  const replayed = (result: Awaited<ReturnType<ReturnType<typeof open>['execute']>>): string => expectErr(result, AuthenticationFailedError).reason;

  it('keeps the token burned when the write of the session failed without an answer (F71): it may have been written, so the same token must not open a second session', async () => {
    const jwt = await providerToken();
    const failing: AgentSessionRepository = { findByTokenHash: (h) => sessions.findByTokenHash(h), findById: (id) => sessions.findById(id), findActiveByAgent: (id) => sessions.findActiveByAgent(id), revokeOpenByProvider: (p, r, c) => sessions.revokeOpenByProvider(p, r, c), save: () => Promise.reject(new Error('the primary went away')) };
    await expect(open(failing).execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt })).rejects.toThrow('the primary went away');
    limiter.reset();
    expect(replayed(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }))).toBe('TOKEN_REPLAYED');
    expect(sessions.snapshots()).toHaveLength(0);
  });

  it('gives the token back when the write of the session was refused for certain (a concurrent change wrote nothing)', async () => {
    const jwt = await providerToken();
    const refusing: AgentSessionRepository = { findByTokenHash: (h) => sessions.findByTokenHash(h), findById: (id) => sessions.findById(id), findActiveByAgent: (id) => sessions.findActiveByAgent(id), revokeOpenByProvider: (p, r, c) => sessions.revokeOpenByProvider(p, r, c), save: () => Promise.resolve(Err(new ConcurrencyError('AgentSession', 's1'))) };
    expect(expectErr(await open(refusing).execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), ConcurrencyError).code).toBe('CONCURRENT_MODIFICATION');
    limiter.reset();
    expectOk(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }));
  });

  it('gives the token back when the access token could not be issued, for the session and for the exchange: nothing was written yet', async () => {
    const jwt = await providerToken();
    const broken: AgentTokenIssuer = { issue: () => Promise.reject(new Error('the signing key is unavailable')) };
    await expect(open(sessions, broken).execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt })).rejects.toThrow('the signing key');
    limiter.reset();
    await expect(exchange(broken).execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), 'the exchange').rejects.toThrow('the signing key');
    limiter.reset();
    expectOk(await exchange().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }));
  });

  it('keeps the token burned when the audit write of the exchange failed (F70): the row may exist, and no access token was handed out', async () => {
    const jwt = await providerToken();
    recorder.failWith = new Error('the outbox could not be written');
    await expect(exchange().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt })).rejects.toThrow('the outbox');
    recorder.failWith = undefined;
    limiter.reset();
    expect(replayed(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }))).toBe('TOKEN_REPLAYED');
    expect(recorder.events).toHaveLength(0);
  });

  it('says in the log, by a constant event and the provider, when the claim could not be given back, and still reports the failure of the login (R4)', async () => {
    const jwt = await providerToken();
    const logger = new FakeAppLogger();
    const stuck: UsedTokenStore = { claim: (t, e) => used.claim(t, e), release: () => Promise.reject(new Error('the store cannot answer')) };
    const stuckVerifier = new JoseExternalTokenVerifier(clock, stuck, () => keys);
    const useCase = new OpenAgentSession(admitting(stuckVerifier, logger), new AgentSessionOpener(issuer, sessions, tokens, contexts, { maxSeconds: 36_000, idleSeconds: 7_200 }));
    expectOk(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: await providerToken() })); // spends the budget
    expectErr(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), RateLimitedError);
    expect(logger.warnings).toEqual([{ event: 'token_claim_release_failed', fields: { provider: 'bridge' } }]);
    limiter.reset();
    expect(replayed(await useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }))).toBe('TOKEN_REPLAYED'); // it stayed burned, the safe side
  });

  it('still burns the token of a login that succeeded, and a replay is refused', async () => {
    const jwt = await providerToken();
    expectOk(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }));
    limiter.reset();
    expect(expectErr(await open().execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt }), AuthenticationFailedError).reason).toBe('TOKEN_REPLAYED');
  });

  it('keeps exactly one winner when the same token is presented concurrently', async () => {
    const jwt = await providerToken();
    const wide = new BudgetRateLimiter(100);
    const useCase = new OpenAgentSession(admitting(verifier, undefined, wide), new AgentSessionOpener(issuer, sessions, tokens, contexts, { maxSeconds: 36_000, idleSeconds: 7_200 }));
    const results = await Promise.all(Array.from({ length: 12 }, () => useCase.execute({ tenantId: TEST_TENANT_ID, subjectToken: jwt })));
    expect(results.filter((r) => r.isOk())).toHaveLength(1);
    expect(sessions.snapshots()).toHaveLength(1);
  });
});
