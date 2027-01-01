import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError, TokenExchangeDisabledError } from '../../domain/identity.errors.js';
import { ExchangeAgentToken } from '../exchange-agent-token.js';
import type { AgentTokenIssuer, ExternalIdentity, ExternalTokenVerifier, TrustedProvider } from '../ports/agent-tokens.js';
import { admissionOf } from '../../../../test/support/admission.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import { NO_JIT } from '../../domain/oidc-settings.js';
import type { SealedSecret } from '../../../shared/application/secret-sealer.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

class StubVerifier implements ExternalTokenVerifier {
  /** The providers each call was given: those of the organization of the sign-in. */
  readonly offered: Array<readonly TrustedProvider[]> = [];
  constructor(private readonly outcome: Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>) {}
  verify(_token: string, providers: readonly TrustedProvider[]): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    this.offered.push(providers);
    return Promise.resolve(this.outcome);
  }
}
/** The token names the agent AND the tenant the exchange ran in (Q5 of ADR-0030). */
const issuer: AgentTokenIssuer = { issue: (agentId, tenantId) => Promise.resolve({ accessToken: `token-for-${agentId}@${tenantId}`, expiresIn: 900 }) };
const IDENTITY = { provider: 'google', subject: 'sub-1' } as const;
const SECRET_TOKEN = 'secret.external.token';

describe('ExchangeAgentToken (ADR-0016)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let recorder: InMemoryEventRecorder;
  let identityLimiter: BudgetRateLimiter;

  beforeEach(() => {
    recorder = new InMemoryEventRecorder();
    identityLimiter = new BudgetRateLimiter(2, 60);
  });
  /** `null` issuer: the deployment has no signing key. */
  const exchange = (verifier: ExternalTokenVerifier, agents: InMemoryAgentRepository, tokenIssuer: AgentTokenIssuer | null = issuer) =>
    new ExchangeAgentToken(admissionOf({ verifier, agents, identityLimiter }), tokenIssuer ?? undefined, recorder, contexts);

  async function agentsWith(identity: boolean, active = true): Promise<{ agents: InMemoryAgentRepository; agentId: string }> {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    if (identity) expectOk(agent.linkIdentity(IDENTITY, ctx));
    if (!active) expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    return { agents, agentId: agent.id };
  }

  it('issues a token for the active agent linked to the verified identity', async () => {
    const { agents, agentId } = await agentsWith(true);
    const issued = expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
    expect(issued).toEqual({ accessToken: `token-for-${agentId}@${TEST_TENANT_ID}`, expiresIn: 900 });
    expect(expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: OTHER_TENANT_ID, subjectToken: 't' })).accessToken).toBe(`token-for-${agentId}@${OTHER_TENANT_ID}`);
  });

  it('passes on the verifier rejection untouched (its reason is for the log)', async () => {
    const { agents } = await agentsWith(true);
    const rejection = new AuthenticationFailedError('TOKEN_EXPIRED');
    const error = expectErr(await exchange(new StubVerifier(Err(rejection)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
    expect(error.reason).toBe('TOKEN_EXPIRED');
  });

  it('passes on a provider outage as its own error, so the caller can retry instead of re-authenticating', async () => {
    const { agents } = await agentsWith(true);
    const outage = new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT');
    const error = expectErr(await exchange(new StubVerifier(Err(outage)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), IdentityProviderUnavailableError);
    expect(error).toBe(outage);
  });

  it.each([
    ['no agent is linked to the identity', false, true],
    ['the agent is inactive', true, false],
  ])('answers the same generic error when %s', async (_, linked, active) => {
    const { agents } = await agentsWith(linked, active);
    const error = expectErr(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
    expect(error.reason).toBe('AGENT_UNAVAILABLE');
    expect(error.message).toBe('Authentication failed');
  });

  // The BFF exchanges for every agent from one address: the budget is the verified identity's (provider + subject), counted after the provider vouched for it.
  describe('the budget of a verified identity', () => {
    it('refuses with a RateLimitedError (and the seconds to wait) once the identity spent its budget, without looking the agent up or issuing anything', async () => {
      const { agents } = await agentsWith(true);
      const issue = vi.spyOn(issuer, 'issue');
      const use = exchange(new StubVerifier(Ok(IDENTITY)), agents);
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      issue.mockClear();
      const limited = expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
      expect(limited.retryAfterSeconds).toBe(60);
      expect(issue).not.toHaveBeenCalled();
      issue.mockRestore();
    });

    it('keys the budget by organization too (ADR-0046 §6): the same identity in another organization has a budget of its own', async () => {
      const { agents } = await agentsWith(true);
      const use = exchange(new StubVerifier(Ok(IDENTITY)), agents);
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
      expectOk(await use.execute({ tenantId: OTHER_TENANT_ID, subjectToken: 't' }));
    });

    it('gives every identity a budget of its own: one agent over its budget does not stop another, and the same subject of another provider is another identity', async () => {
      const { agents } = await agentsWith(true);
      const use = (identity: ExternalIdentity) => exchange(new StubVerifier(Ok(identity)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' });
      expectOk(await use(IDENTITY));
      expectOk(await use(IDENTITY));
      expectErr(await use(IDENTITY), RateLimitedError);
      expectErr(await use({ provider: 'google', subject: 'sub-2' }), AuthenticationFailedError); // not limited: it is looked up (and unknown)
      expectErr(await use({ provider: 'other', subject: 'sub-1' }), AuthenticationFailedError);
    });

    it('counts identities nobody holds as well, so an ordinary provider account cannot knock without limit', async () => {
      const { agents } = await agentsWith(true);
      const use = exchange(new StubVerifier(Ok({ provider: 'google', subject: 'stranger' })), agents);
      expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
      expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
      expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
    });

    it('spends nothing for a token that does not verify (that is the brake of the address, before the body)', async () => {
      const { agents } = await agentsWith(true);
      const bad = exchange(new StubVerifier(Err(new AuthenticationFailedError('BAD_SIGNATURE'))), agents);
      for (let i = 0; i < 5; i += 1) expectErr(await bad.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
      expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
    });

    it('lets the identity in again when the window is over', async () => {
      const { agents } = await agentsWith(true);
      const use = exchange(new StubVerifier(Ok(IDENTITY)), agents);
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expectErr(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
      identityLimiter.reset();
      expectOk(await use.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
    });
  });

  it('is disabled without a signing key only: providers are each organization\'s, read at every sign-in (ADR-0046)', async () => {
    const { agents } = await agentsWith(true);
    expectErr(await exchange(new StubVerifier(Ok(IDENTITY)), agents, null).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), TokenExchangeDisabledError);
  });

  // ADR-0046 §7: the organization is resolved first; the token may only come from ITS enabled providers.
  describe('the providers of the organization of the sign-in', () => {
    // F28: the budget is keyed by the tenant of the command, so the providers must be read for that same tenant: anything else is a bug, and fails closed.
    it('fails closed when the tenant of the command is not the tenant of the work in progress', async () => {
      const { agents } = await agentsWith(true);
      const providers = new InMemoryAgentIdentityProviderRepository(); // the store of the test tenant (TEST_TENANT_ID)
      const verifier = new StubVerifier(Ok(IDENTITY));
      const useCase = new ExchangeAgentToken(admissionOf({ verifier, agents, providers }), issuer, recorder, contexts);
      await expect(useCase.execute({ tenantId: OTHER_TENANT_ID, subjectToken: 't' })).rejects.toMatchObject({ name: 'TenantIsolationError' }); // the store's fault (infrastructure), named rather than imported
      expect([verifier.offered, recorder.events]).toEqual([[], []]);
    });

    // ADR-0046 §3, §5: an ID token of an OIDC provider is bound to a sign-in attempt (its nonce) that only the authorization code flow checks. Its audience is a client id
    // the organization chose, so a verifier offered it would let anybody holding an ID token of that client exchange it here, replayed and unbound.
    it('never offers an OIDC or Google Workspace provider to the verifier: their ID tokens sign in through the code flow only', async () => {
      const { agents } = await agentsWith(true);
      const providers = new InMemoryAgentIdentityProviderRepository();
      const issuerUrl = 'https://login.acme.example.com';
      const oidc = expectOk(AgentIdentityProvider.createOidc({
        kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer: issuerUrl, clientId: 'tasuke-staff', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
        redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT, endpoints: { authorizationEndpoint: `${issuerUrl}/a`, tokenEndpoint: `${issuerUrl}/t`, jwksUri: `${issuerUrl}/k` },
      }, ctx));
      expectOk(await providers.save(oidc));
      const verifier = new StubVerifier(Ok(IDENTITY));
      await new ExchangeAgentToken(admissionOf({ verifier, agents, providers }), issuer, recorder, contexts).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' });
      expect(verifier.offered).toEqual([[]]);
    });

    it('hands the verifier the enabled providers of the organization only, each with the fetch rules of who manages it', async () => {
      const { agents } = await agentsWith(true);
      const providers = new InMemoryAgentIdentityProviderRepository();
      const own = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, ctx));
      const env = expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 }, ctx));
      const off = expectOk(AgentIdentityProvider.create({ slug: 'old-sso', displayName: 'Old', issuer: 'https://old.example.com', jwksUri: 'https://old.example.com/jwks', ssoUrl: 'https://old.example.com/sso' }, ctx));
      expectOk(off.disable(ctx));
      for (const provider of [own, env, off]) expectOk(await providers.save(provider));
      const verifier = new StubVerifier(Ok(IDENTITY));
      await new ExchangeAgentToken(admissionOf({ verifier, agents, providers }), issuer, recorder, contexts).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' });
      expect(verifier.offered).toEqual([
        [
          { slug: 'acme-sso', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', audience: 'tasuke-agent', requireJti: true, maxTokenAgeSeconds: 60, fetchPolicy: 'STRICT' },
          { slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', audience: 'tasuke-agent', requireJti: true, maxTokenAgeSeconds: 60, fetchPolicy: 'INSTALLATION' },
        ],
      ]);
    });
  });

  // ADR-0017 / auth-and-identity: "Audit records the agent". The audit trail is a projection of events (ADR-0021), so an exchange that is not an aggregate change records its own.
  describe('the audit trail (ADR-0021): ids and facts only, never a token, a subject or a claim', () => {
    it('records token-exchanged with the agent and the provider, by the agent as the actor in the tenant of the request, once the identity is linked to an active agent', async () => {
      const { agents, agentId } = await agentsWith(true);
      // Not the default tenant: an exchange that dropped the tenant of the request for the default one would pass unnoticed.
      expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: OTHER_TENANT_ID, subjectToken: SECRET_TOKEN }));
      expect(recorder.events).toHaveLength(1);
      expect(recorder.events[0]).toMatchObject({
        type: 'identity.token-exchanged',
        tenantId: OTHER_TENANT_ID,
        aggregateType: 'Agent',
        aggregateId: agentId,
        productId: null,
        actor: { type: 'AGENT', id: agentId },
        payload: { agentId, provider: 'google' },
        schemaVersion: 1,
      });
    });

    // A verified identity that no active agent holds is logged (the controller does, with the provider and a constant reason), never audited: any ordinary account of the
    // provider could otherwise grow the outbox and the audit trail (ADR-0021). The error carries the provider (a configured slug) and nothing that identifies the person.
    it.each([
      ['no agent is linked to the identity', false, true],
      ['the agent is inactive', true, false],
    ])('records nothing when %s, and names the provider (never the subject) in the refusal so the log can', async (_, linked, active) => {
      const { agents } = await agentsWith(linked, active);
      const error = expectErr(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: SECRET_TOKEN }), AuthenticationFailedError);
      expect(recorder.events).toEqual([]);
      expect(error.provider).toBe('google');
      expect(JSON.stringify(error)).not.toContain('sub-1');
    });

    // A credential that did not verify proves nobody and costs the attacker nothing: an audit row for each would let anyone grow stores that are kept for months (ADR-0191 §6),
    // so those are logged (a constant reason) and rate limited, not audited.
    it.each([
      ['a token that does not verify', new AuthenticationFailedError('BAD_SIGNATURE')],
      ['a provider that cannot answer', new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT')],
    ])('records nothing for %s', async (_, failure) => {
      const { agents } = await agentsWith(true);
      await exchange(new StubVerifier(Err(failure)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: SECRET_TOKEN });
      expect(recorder.events).toEqual([]);
    });

    it('records nothing when the exchange is disabled', async () => {
      const { agents } = await agentsWith(true);
      await exchange(new StubVerifier(Ok(IDENTITY)), agents, null).execute({ tenantId: TEST_TENANT_ID, subjectToken: SECRET_TOKEN });
      expect(recorder.events).toEqual([]);
    });

    it('never puts the token, the subject or a name in an event', async () => {
      const { agents } = await agentsWith(true);
      expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: SECRET_TOKEN }));
      const text = JSON.stringify(recorder.events);
      for (const secret of [SECRET_TOKEN, 'sub-1', 'Ada']) expect(text).not.toContain(secret);
    });

    // The token comes first, then the record: an event never claims a token that was never issued. If recording then fails the fault propagates and the token is never handed out
    // (the store that holds the agents is the one that holds the outbox, so it is the same outage).
    it('issues the token and then records the exchange', async () => {
      const { agents } = await agentsWith(true);
      const calls: string[] = [];
      const issue = vi.spyOn(issuer, 'issue').mockImplementation((agentId) => {
        calls.push(`issue:${recorder.events.length}`);
        return Promise.resolve({ accessToken: `token-for-${agentId}`, expiresIn: 900 });
      });
      expectOk(await exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
      expect(calls).toEqual(['issue:0']); // nothing was recorded yet when the token was issued
      expect(recorder.events).toHaveLength(1);
      issue.mockRestore();
    });

    it('records nothing when the token cannot be issued: the fault propagates and no event claims a token that never existed', async () => {
      const { agents } = await agentsWith(true);
      const issue = vi.spyOn(issuer, 'issue').mockRejectedValue(new Error('the signing key is unusable'));
      await expect(exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' })).rejects.toThrow('the signing key is unusable');
      expect(recorder.events).toEqual([]);
      issue.mockRestore();
    });

    it('hands out no token when the event cannot be recorded: the fault propagates', async () => {
      const { agents } = await agentsWith(true);
      recorder.failWith = new Error('the store went away');
      await expect(exchange(new StubVerifier(Ok(IDENTITY)), agents).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' })).rejects.toThrow('the store went away');
    });
  });
});
