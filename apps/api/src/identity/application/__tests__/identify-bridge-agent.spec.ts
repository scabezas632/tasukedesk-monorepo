import { describe, expect, it } from 'vitest';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { admissionOf } from '../../../../test/support/admission.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Agent, AGENT_RENAMED } from '../../domain/agent.js';
import { AuthenticationFailedError, RateLimitedError } from '../../domain/identity.errors.js';
import type { IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import { IdentifyBridgeAgent } from '../identify-bridge-agent.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../ports/agent-tokens.js';

const IDENTITY = { provider: 'google', subject: 'sub-1' } as const;

/** A verifier that vouches for `outcome` and counts how many claims were given back. */
const verifierOf = (outcome: Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>, released: { count: number }): ExternalTokenVerifier => ({
  verify: () => Promise.resolve(outcome.isOk() ? Ok({ ...outcome.unwrap(), release: () => ((released.count += 1), Promise.resolve()) }) : outcome),
});

describe('IdentifyBridgeAgent (ADR-0103 §2 step 2: the bridge signs in for an MCP authorization, without a panel session)', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const agentsWith = async (active: boolean): Promise<{ agents: InMemoryAgentRepository; agentId: string }> => {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity(IDENTITY, ctx));
    if (!active) expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    return { agents, agentId: agent.id };
  };

  it('answers the ACTIVE agent that holds the verified identity, and keeps the token spent', async () => {
    const { agents, agentId } = await agentsWith(true);
    const released = { count: 0 };
    const identified = expectOk(await new IdentifyBridgeAgent(admissionOf({ verifier: verifierOf(Ok(IDENTITY), released), agents })).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
    expect(identified).toEqual({ agentId, provider: 'google', subject: 'sub-1' });
    expect(released.count).toBe(0);
  });

  it('refuses an inactive agent, an unknown identity and a bad token like the panel sign-in, and gives the token back when it was not the token\'s fault', async () => {
    const inactive = await agentsWith(false);
    const released = { count: 0 };
    const error = expectErr(await new IdentifyBridgeAgent(admissionOf({ verifier: verifierOf(Ok(IDENTITY), released), agents: inactive.agents })).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError);
    expect([error.reason, released.count]).toEqual(['AGENT_UNAVAILABLE', 1]);
    const { agents } = await agentsWith(true);
    expect(expectErr(await new IdentifyBridgeAgent(admissionOf({ verifier: verifierOf(Err(new AuthenticationFailedError('TOKEN_EXPIRED')), released), agents })).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), AuthenticationFailedError).reason).toBe('TOKEN_EXPIRED');
  });

  it('spends the budget of the verified identity (a 429 apart)', async () => {
    const { agents } = await agentsWith(true);
    const identify = new IdentifyBridgeAgent(admissionOf({ verifier: verifierOf(Ok(IDENTITY), { count: 0 }), agents, identityLimiter: new BudgetRateLimiter(0) }));
    expectErr(await identify.execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }), RateLimitedError);
  });

  // User decision 2026-11-09 (ADR-0103 §2): ADR-0102 §3.2 is the panel's sign-in alone; an MCP sign-in only lends the identity to the authorization.
  it('never takes the name of the hand-off: the agent stays as it was and nobody is told of a rename', async () => {
    const { agents, agentId } = await agentsWith(true);
    const before = (await agents.findById(agentId)).unwrap().toSnapshot();
    const events = agents.outbox.length;
    expectOk(await new IdentifyBridgeAgent(admissionOf({ verifier: verifierOf(Ok({ ...IDENTITY, name: 'Ada Lovelace' }), { count: 0 }), agents })).execute({ tenantId: TEST_TENANT_ID, subjectToken: 't' }));
    expect((await agents.findById(agentId)).unwrap().toSnapshot()).toEqual(before);
    expect(agents.outbox.slice(events).filter((event) => event.type === AGENT_RENAMED)).toEqual([]);
  });
});
