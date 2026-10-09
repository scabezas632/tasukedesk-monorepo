import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ActorRefAssembler } from '../../../application/actor-ref.assembler.js';
import { AuthenticationNotConfiguredError } from '../../../domain/identity.errors.js';
import { AgentAuthGuard } from '../agent-auth.guard.js';
import type { RequestTenant } from '../../../../shared/infrastructure/tenancy/request-tenant.js';
import { Agent } from '../../../domain/agent.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { expectOk } from '../../../../../test/support/result.js';

const context = (headers: Record<string, string> = {}): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

describe('AgentAuthGuard in a deployment without the signing key', () => {
  let errorLog: MockInstance<Logger['error']>;
  let guard: AgentAuthGuard;

  beforeEach(() => {
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guard = new AgentAuthGuard(undefined, new InMemoryAgentRepository(), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), { stamp: () => TEST_TENANT_ID });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers the not-configured problem to every request', async () => {
    for (let i = 0; i < 3; i += 1) {
      const failure = await guard.canActivate(context()).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(DomainProblemException);
      expect((failure as DomainProblemException).domainError).toBeInstanceOf(AuthenticationNotConfiguredError);
    }
  });

  it('logs the misconfiguration once, not on every request (an operator problem must not become a log flood)', async () => {
    for (let i = 0; i < 50; i += 1) await guard.canActivate(context()).catch(() => undefined);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('agent_auth_not_configured variable=AGENT_TOKEN_SIGNING_KEY');
  });
});

describe('AgentAuthGuard and the tenant of the request (ADR-0030)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const make = async () => {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await agents.save(agent));
    let stamps = 0;
    const tenant: RequestTenant = { stamp: () => ((stamps += 1), OTHER_TENANT_ID) };
    const guard = new AgentAuthGuard({ verify: () => Promise.resolve(Ok(agent.id)) }, agents, new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), tenant);
    return { guard, agent, stamps: () => stamps };
  };

  it('puts the tenant it stamped for the request on the AGENT actor', async () => {
    const { guard, agent, stamps } = await make();
    const request: { headers: Record<string, string>; tasukeActor?: unknown } = { headers: { authorization: 'Bearer a.b.c' } };
    expect(await guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext)).toBe(true);
    expect(request.tasukeActor).toMatchObject({ type: 'AGENT', tenantId: OTHER_TENANT_ID, agentId: agent.id });
    expect(stamps()).toBe(1);
  });

  it('stamps no tenant for a request without credentials', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { guard, stamps } = await make();
    expect(await guard.canActivate(context()).catch((error: unknown) => error)).toBeInstanceOf(DomainProblemException);
    expect(stamps()).toBe(0);
    vi.restoreAllMocks();
  });
});
