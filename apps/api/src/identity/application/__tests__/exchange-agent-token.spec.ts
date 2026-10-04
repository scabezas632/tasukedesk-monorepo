import { describe, expect, it } from 'vitest';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, TokenExchangeDisabledError } from '../../domain/identity.errors.js';
import { ExchangeAgentToken } from '../exchange-agent-token.js';
import type { AgentTokenIssuer, ExternalIdentity, ExternalTokenVerifier } from '../ports/agent-tokens.js';

class StubVerifier implements ExternalTokenVerifier {
  constructor(private readonly outcome: Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>) {}
  verify(): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    return Promise.resolve(this.outcome);
  }
}
const issuer: AgentTokenIssuer = { issue: (agentId) => Promise.resolve({ accessToken: `token-for-${agentId}`, expiresIn: 900 }) };
const IDENTITY = { provider: 'google', subject: 'sub-1' } as const;

describe('ExchangeAgentToken (ADR-0016)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } });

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
    const issued = expectOk(await new ExchangeAgentToken(new StubVerifier(Ok(IDENTITY)), agents, issuer).execute({ subjectToken: 't' }));
    expect(issued).toEqual({ accessToken: `token-for-${agentId}`, expiresIn: 900 });
  });

  it('passes on the verifier rejection untouched (its reason is for the log)', async () => {
    const { agents } = await agentsWith(true);
    const rejection = new AuthenticationFailedError('TOKEN_EXPIRED');
    const error = expectErr(await new ExchangeAgentToken(new StubVerifier(Err(rejection)), agents, issuer).execute({ subjectToken: 't' }), AuthenticationFailedError);
    expect(error.reason).toBe('TOKEN_EXPIRED');
  });

  it('passes on a provider outage as its own error, so the caller can retry instead of re-authenticating', async () => {
    const { agents } = await agentsWith(true);
    const outage = new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT');
    const error = expectErr(await new ExchangeAgentToken(new StubVerifier(Err(outage)), agents, issuer).execute({ subjectToken: 't' }), IdentityProviderUnavailableError);
    expect(error).toBe(outage);
  });

  it.each([
    ['no agent is linked to the identity', false, true],
    ['the agent is inactive', true, false],
  ])('answers the same generic error when %s', async (_, linked, active) => {
    const { agents } = await agentsWith(linked, active);
    const error = expectErr(await new ExchangeAgentToken(new StubVerifier(Ok(IDENTITY)), agents, issuer).execute({ subjectToken: 't' }), AuthenticationFailedError);
    expect(error.reason).toBe('AGENT_UNAVAILABLE');
    expect(error.message).toBe('Authentication failed');
  });

  it('is disabled without a verifier or an issuer', async () => {
    const { agents } = await agentsWith(true);
    expectErr(await new ExchangeAgentToken(undefined, agents, issuer).execute({ subjectToken: 't' }), TokenExchangeDisabledError);
    expectErr(await new ExchangeAgentToken(new StubVerifier(Ok(IDENTITY)), agents, undefined).execute({ subjectToken: 't' }), TokenExchangeDisabledError);
  });
});
