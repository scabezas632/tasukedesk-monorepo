import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ActorRefAssembler } from '../../../application/actor-ref.assembler.js';
import { AuthenticationNotConfiguredError } from '../../../domain/identity.errors.js';
import { AgentAuthGuard } from '../agent-auth.guard.js';
import { TenantResolver } from '../../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { TenantDirectoryReader } from '../../../../shared/infrastructure/directory/global-directory.js';
import { Agent } from '../../../domain/agent.js';
import { None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { AuthenticationFailedError, TenantSuspendedError } from '../../../domain/identity.errors.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, testTenants } from '../../../../../test/support/tenant.js';
import { expectOk } from '../../../../../test/support/result.js';

const context = (headers: Record<string, string> = {}): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

describe('AgentAuthGuard in a deployment without the signing key', () => {
  let errorLog: MockInstance<Logger['error']>;
  let guard: AgentAuthGuard;

  beforeEach(() => {
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guard = new AgentAuthGuard(undefined, new InMemoryAgentRepository(), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), { stampFromAgentToken: () => Promise.resolve({ kind: 'UNKNOWN' as const }) });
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

describe('AgentAuthGuard and the tenant of the request (ADR-0030 §3, Q5)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  /** An agent of OTHER_TENANT_ID, a directory that knows `known` tenants, and a verifier that answers a token naming the agent and `tokenTenant`. */
  const make = async (tokenTenant: TenantId, known: readonly TenantId[] = [OTHER_TENANT_ID], suspended: readonly TenantId[] = []) => {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } })));
    await inTenant(OTHER_TENANT_ID, async () => expectOk(await agents.save(agent)));
    const asked: TenantId[] = [];
    const directory: TenantDirectoryReader = {
      tenantOfProduct: () => Promise.resolve(None),
      tenantOfGroup: () => Promise.resolve(None),
      tenantOfApiKey: () => Promise.resolve(None),
      tenantOfPersonalAccessToken: () => Promise.resolve(None),
      statusOfTenant: (tenantId) => (
        asked.push(tenantId), Promise.resolve(known.includes(tenantId) ? Some('ACTIVE' as const) : suspended.includes(tenantId) ? Some('SUSPENDED' as const) : None)
      ),
      tenantOfSessionToken: () => Promise.resolve(None),
    tenantOfSlug: () => Promise.resolve(None),
    };
    const guard = new AgentAuthGuard(
      { verify: () => Promise.resolve(Ok({ agentId: agent.id, tenantId: tokenTenant })) },
      agents,
      new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }),
      new TenantResolver(testTenants, directory), // the context the in-memory store reads too
    );
    return { guard, agent, asked };
  };
  const run = (guard: AgentAuthGuard, headers: Record<string, string> = { authorization: 'Bearer a.b.c' }) => {
    const request: { headers: Record<string, string>; tasukeActor?: unknown } = { headers };
    return testTenants.open(() =>
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext).then(
        () => ({ actor: request.tasukeActor, tenant: testTenants.current() }),
        (error: unknown) => error,
      ),
    );
  };
  const reasonOf = (failure: unknown): string => ((failure as DomainProblemException).domainError as AuthenticationFailedError).reason;

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves the tenant the token names through the directory, stamps it, and loads the agent and its actor in it', async () => {
    const { guard, agent, asked } = await make(OTHER_TENANT_ID);
    expect(await run(guard)).toMatchObject({ actor: { type: 'AGENT', tenantId: OTHER_TENANT_ID, agentId: agent.id }, tenant: OTHER_TENANT_ID });
    expect(asked).toEqual([OTHER_TENANT_ID]);
  });

  it('refuses a token that names a tenant the directory does not hold, with the generic 401', async () => {
    const { guard } = await make(OTHER_TENANT_ID, []);
    expect(reasonOf(await run(guard))).toBe('UNKNOWN_TENANT');
  });

  // F17, Q4: the organization is suspended. The agent proved who they are (a token Tasuke signed), so they learn why: 403 TENANT_SUSPENDED, no challenge, and none
  // of the tenant's data is read (the agent is not even loaded).
  it('refuses an agent of a suspended tenant with 403 TENANT_SUSPENDED, reading nothing of it', async () => {
    const { guard } = await make(OTHER_TENANT_ID, [], [OTHER_TENANT_ID]);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failure = await run(guard);
    expect(failure).toBeInstanceOf(DomainProblemException);
    expect((failure as DomainProblemException).domainError).toBeInstanceOf(TenantSuspendedError);
    expect((failure as DomainProblemException).domainError.code).toBe('TENANT_SUSPENDED');
    expect((failure as DomainProblemException).headers).toEqual({});
    expect(warn).toHaveBeenCalledWith('agent_auth_refused reason=TENANT_SUSPENDED');
  });

  it('refuses a token whose tenant is not the agent\'s: the agent is not found in it (Q5)', async () => {
    const { guard } = await make(TEST_TENANT_ID, [TEST_TENANT_ID, OTHER_TENANT_ID]); // the agent lives in OTHER_TENANT_ID
    expect(reasonOf(await run(guard))).toBe('AGENT_UNAVAILABLE');
  });

  it('asks the directory nothing for a request without credentials', async () => {
    const { guard, asked } = await make(OTHER_TENANT_ID);
    expect(reasonOf(await run(guard, {}))).toBe('MISSING_CREDENTIALS');
    expect(asked).toEqual([]);
  });
});
