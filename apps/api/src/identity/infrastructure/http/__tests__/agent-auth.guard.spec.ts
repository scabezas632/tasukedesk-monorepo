import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { InMemoryPersonalAccessTokenRepository } from '../../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ActorRefAssembler } from '../../../application/actor-ref.assembler.js';
import { AuthenticationNotConfiguredError } from '../../../domain/identity.errors.js';
import { AuthenticatePersonalAccessToken } from '../../../application/authenticate-personal-access-token.js';
import { CryptoPersonalAccessTokenSecrets } from '../../../infrastructure/crypto-personal-access-token-secrets.js';
import { AgentAuthGuard } from '../agent-auth.guard.js';
import { TenantResolver } from '../../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { TenantDirectoryReader } from '../../../../shared/infrastructure/directory/global-directory.js';
import { Agent } from '../../../domain/agent.js';
import { PersonalAccessToken } from '../../../domain/personal-access-token.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { AuthenticationFailedError, TenantSuspendedError } from '../../../domain/identity.errors.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, testTenants } from '../../../../../test/support/tenant.js';
import { expectOk } from '../../../../../test/support/result.js';

/** The JWT path never reaches it: these specs pin that a token that is not `tsp_` is none of its business. */
const noPersonalAccessTokens = { execute: () => Promise.reject(new Error('the JWT path must not authenticate a personal access token')) } as unknown as AuthenticatePersonalAccessToken;

const context = (headers: Record<string, string> = {}): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

describe('AgentAuthGuard in a deployment without the signing key', () => {
  let errorLog: MockInstance<Logger['error']>;
  let guard: AgentAuthGuard;

  beforeEach(() => {
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guard = new AgentAuthGuard(undefined, new InMemoryAgentRepository(), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), { stampFromAgentToken: () => Promise.resolve({ kind: 'UNKNOWN' as const }), stampFromPersonalAccessToken: () => Promise.resolve(None) }, noPersonalAccessTokens, new CryptoPersonalAccessTokenSecrets());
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
      noPersonalAccessTokens,
      new CryptoPersonalAccessTokenSecrets(),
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

// ADR-0131 §1, §2, §5: a Bearer value that starts with `tsp_` is a personal access token.
describe('AgentAuthGuard and personal access tokens (ADR-0131)', () => {
  const NOW = new Date('2026-06-01T12:00:00.000Z');
  const secrets = new CryptoPersonalAccessTokenSecrets();
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } });

  const make = async (options: { directory?: 'KNOWN' | 'UNKNOWN' | 'SUSPENDED'; enabled?: boolean; jwtVerifies?: boolean } = {}) => {
    const { directory = 'KNOWN', enabled = true, jwtVerifies = true } = options;
    const agents = new InMemoryAgentRepository();
    const tokens = new InMemoryPersonalAccessTokenRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada', tenantAdmin: true }, system()));
    await inTenant(OTHER_TENANT_ID, async () => expectOk(await agents.save(agent)));
    const generated = secrets.generate();
    await inTenant(OTHER_TENANT_ID, async () =>
      expectOk(await tokens.save(expectOk(PersonalAccessToken.issue({ agentId: agent.id, name: 'ci', prefix: generated.prefix, secretHash: generated.secretHash, expiresAt: null }, system())))),
    );
    const asked: string[] = [];
    const directoryReader: TenantDirectoryReader = {
      tenantOfProduct: () => Promise.resolve(None),
      tenantOfGroup: () => Promise.resolve(None),
      tenantOfApiKey: () => Promise.resolve(None),
      tenantOfPersonalAccessToken: (hash) => (asked.push(hash), Promise.resolve(directory === 'UNKNOWN' || hash !== generated.secretHash ? None : Some(OTHER_TENANT_ID))),
      statusOfTenant: () => Promise.resolve(directory === 'SUSPENDED' ? Some('SUSPENDED' as const) : Some('ACTIVE' as const)),
      tenantOfSessionToken: () => Promise.resolve(None),
      tenantOfSlug: () => Promise.resolve(None),
    };
    const assembler = new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) });
    const authenticate = new AuthenticatePersonalAccessToken(tokens, secrets, { isOn: () => Promise.resolve(enabled) }, agents, assembler, new FakeClock(NOW), () => undefined);
    const verified: string[] = [];
    const guard = new AgentAuthGuard(
      { verify: (token) => (verified.push(token), Promise.resolve(jwtVerifies ? Ok({ agentId: agent.id, tenantId: OTHER_TENANT_ID }) : Err(new AuthenticationFailedError('TOKEN_EXPIRED')))) },
      agents,
      assembler,
      new TenantResolver(testTenants, directoryReader),
      authenticate,
      secrets,
    );
    return { guard, agent, generated, asked, verified, tokens };
  };
  const run = (guard: AgentAuthGuard, headers: Record<string, string>) => {
    const request: { headers: Record<string, string>; tasukeActor?: unknown; tasukeSessionId?: string } = { headers };
    return testTenants.open(() =>
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext).then(
        () => ({ actor: request.tasukeActor, sessionId: request.tasukeSessionId, tenant: testTenants.current() }),
        (error: unknown) => error,
      ),
    );
  };
  const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });
  const problemOf = (failure: unknown) => failure as DomainProblemException;
  const reasonOf = (failure: unknown): string => (problemOf(failure).domainError as AuthenticationFailedError).reason;
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts the owner on the request as an AGENT actor of the directory tenant, never an administrator, with the token marker and no session id', async () => {
    const { guard, agent, generated, asked, verified } = await make();
    const result = await run(guard, bearer(generated.plaintext));
    expect(result).toMatchObject({ actor: { type: 'AGENT', tenantId: OTHER_TENANT_ID, agentId: agent.id, tenantAdmin: false, credential: 'PERSONAL_ACCESS_TOKEN' }, tenant: OTHER_TENANT_ID });
    expect((result as { sessionId?: string }).sessionId).toBeUndefined();
    expect(asked).toEqual([generated.secretHash]); // the directory is asked by the hash of the secret, never the secret
    expect(verified).toEqual([]); // the JWT verifier never sees it
  });

  it('accepts the scheme in any letter case, like the JWT path', async () => {
    const { guard, generated } = await make();
    expect(await run(guard, { authorization: `bearer ${generated.plaintext}` })).toMatchObject({ actor: { credential: 'PERSONAL_ACCESS_TOKEN' } });
  });

  it('refuses a request with an Origin header, even with a valid token, and asks the directory nothing', async () => {
    const { guard, generated, asked } = await make();
    const failure = await run(guard, { ...bearer(generated.plaintext), origin: 'https://evil.example' });
    expect(failure).toBeInstanceOf(DomainProblemException);
    expect(reasonOf(failure)).toBe('BROWSER_ORIGIN');
    expect(problemOf(failure).headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
    expect(asked).toEqual([]);
  });

  it('refuses a value that starts with tsp_ but is not shaped like a token, without asking the directory', async () => {
    const { guard, asked, verified } = await make();
    const failure = await run(guard, bearer('tsp_nope'));
    expect(reasonOf(failure)).toBe('MALFORMED_TOKEN');
    expect(problemOf(failure).headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
    expect(asked).toEqual([]);
    expect(verified).toEqual([]);
  });

  it('refuses a token the directory does not know, as UNKNOWN_KEY, before reading anything of a tenant', async () => {
    const { guard, generated } = await make({ directory: 'UNKNOWN' });
    expect(reasonOf(await run(guard, bearer(generated.plaintext)))).toBe('UNKNOWN_KEY');
  });

  it('refuses the token of a suspended tenant with the generic 401 (the directory entry is all it proves)', async () => {
    const { guard, generated } = await make({ directory: 'SUSPENDED' });
    expect(reasonOf(await run(guard, bearer(generated.plaintext)))).toBe('UNKNOWN_KEY');
  });

  it('refuses with the generic 401 and a Bearer challenge whatever the use case says (switch off, wrong secret)', async () => {
    const off = await make({ enabled: false });
    const failure = await run(off.guard, bearer(off.generated.plaintext));
    expect(reasonOf(failure)).toBe('PERSONAL_ACCESS_TOKENS_DISABLED');
    expect(problemOf(failure).domainError).toBeInstanceOf(AuthenticationFailedError);
    expect(problemOf(failure).headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
    const tampered = await make();
    expect(reasonOf(await run(tampered.guard, bearer(`tsp_${tampered.generated.prefix}_${'z'.repeat(43)}`)))).toBe('UNKNOWN_KEY'); // unknown to the directory by hash
  });

  it('logs a constant reason only: neither the token, its secret nor the header', async () => {
    const { guard, generated } = await make({ enabled: false });
    await run(guard, bearer(generated.plaintext));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('agent_auth_failed reason=PERSONAL_ACCESS_TOKENS_DISABLED');
    expect(logged).not.toContain(generated.plaintext);
    expect(logged).not.toContain(generated.secretHash);
    expect(logged).not.toContain(generated.prefix);
    expect(logged).not.toContain('Bearer');
  });

  it('serves a token in a deployment without the signing key, which only the JWT path needs', async () => {
    const { generated } = await make();
    const withoutKey = new AgentAuthGuard(undefined, new InMemoryAgentRepository(), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), { stampFromAgentToken: () => Promise.resolve({ kind: 'UNKNOWN' as const }), stampFromPersonalAccessToken: () => Promise.resolve(None) }, noPersonalAccessTokens, secrets);
    const failure = await run(withoutKey, bearer(generated.plaintext));
    expect(reasonOf(failure)).toBe('UNKNOWN_KEY'); // it reached the token path (the JWT path would have answered the not-configured problem)
  });

  describe('the JWT path is the one it was', () => {
    it('does not treat a JWT, an API key or a bare value as a personal access token', async () => {
      const { guard, agent, verified } = await make();
      expect(await run(guard, bearer('a.b.c'))).toMatchObject({ actor: { agentId: agent.id, tenantAdmin: true }, tenant: OTHER_TENANT_ID });
      expect(verified).toEqual(['a.b.c']);
      await run(guard, bearer(`tsk_0000000000000001_${'z'.repeat(43)}`));
      expect(verified).toHaveLength(2); // an API key goes to the JWT verifier, which refuses it
    });

    it('keeps the actor of a JWT free of the token marker, administrator included', async () => {
      const { guard } = await make();
      const result = (await run(guard, bearer('a.b.c'))) as { actor: Record<string, unknown> };
      expect(result.actor['credential']).toBeUndefined();
      expect(result.actor['tenantAdmin']).toBe(true);
    });

    it('does not apply the Origin refusal to a JWT: panels and browsers call with a session token', async () => {
      const { guard, agent } = await make();
      expect(await run(guard, { ...bearer('a.b.c'), origin: 'https://panel.example' })).toMatchObject({ actor: { agentId: agent.id } });
    });

    it('keeps the verifier failure reason, a missing header and a header that is not Bearer', async () => {
      const { guard } = await make({ jwtVerifies: false });
      expect(reasonOf(await run(guard, bearer('a.b.c')))).toBe('TOKEN_EXPIRED');
      expect(reasonOf(await run(guard, {}))).toBe('MISSING_CREDENTIALS');
      expect(reasonOf(await run(guard, { authorization: 'Basic tsp_abc' }))).toBe('MISSING_CREDENTIALS');
    });

    it('does not take tsp_ in the middle of a value, or a different case, for a personal access token', async () => {
      const { guard, verified } = await make({ jwtVerifies: false });
      await run(guard, bearer('xtsp_abc'));
      await run(guard, bearer('TSP_abc'));
      expect(verified).toEqual(['xtsp_abc', 'TSP_abc']);
    });
  });
});
