import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { InvalidAgentDataError } from '../../domain/identity.errors.js';
import { BootstrapPlatformAdmin, BOOTSTRAP_ACTOR_REASON } from '../bootstrap-platform-admin.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const COMMAND = { tenantId: TEST_TENANT_ID, provider: 'google', subject: 'seed-subject-1', displayName: 'Root Admin', email: 'root@example.test' } as const;

describe('BootstrapPlatformAdmin (ADR-0017: the first PLATFORM_ADMIN comes from deployment config)', () => {
  let agents: InMemoryAgentRepository;
  let bootstrap: BootstrapPlatformAdmin;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    bootstrap = new BootstrapPlatformAdmin(agents, new InMemoryUnitOfWork(), contexts);
  });

  it('creates an active platform admin with its identity, acting as SYSTEM in the tenant of the command', async () => {
    // Not the default tenant: a bootstrap that dropped the tenant of its command for the default one would pass unnoticed.
    const outcome = expectOk(await bootstrap.execute({ ...COMMAND, tenantId: OTHER_TENANT_ID }));
    expect(outcome.kind).toBe('CREATED');
    const access = (await agents.findActive('google', 'seed-subject-1')).unwrap();
    expect(access).toMatchObject({ platformAdmin: true, memberships: [] });
    expect(agents.outbox.map((e) => e.type)).toEqual(['identity.agent-registered', 'identity.identity-linked']);
    expect(agents.outbox.every((e) => e.actor.type === 'SYSTEM' && e.actor.id === BOOTSTRAP_ACTOR_REASON)).toBe(true);
    expect(agents.outbox.map((e) => e.tenantId)).toEqual([OTHER_TENANT_ID, OTHER_TENANT_ID]);
  });

  it('works without an e-mail', async () => {
    expectOk(await bootstrap.execute({ tenantId: TEST_TENANT_ID, provider: 'google', subject: 's', displayName: 'Root' }));
    expect(await agents.countActivePlatformAdmins()).toBe(1);
  });

  it('is idempotent: with an active platform admin it writes nothing', async () => {
    expectOk(await bootstrap.execute(COMMAND));
    const events = agents.outbox.length;
    expect(expectOk(await bootstrap.execute(COMMAND)).kind).toBe('ALREADY_PRESENT');
    expect(expectOk(await bootstrap.execute({ ...COMMAND, subject: 'another' })).kind).toBe('ALREADY_PRESENT');
    expect(agents.outbox).toHaveLength(events);
    expect(await agents.countActivePlatformAdmins()).toBe(1);
  });

  it('seeds again when the only platform admin is inactive (nobody could administer otherwise)', async () => {
    const created = expectOk(await bootstrap.execute(COMMAND));
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const root = (await agents.findById(created.kind === 'CREATED' ? created.agentId : '')).unwrap();
    expectOk(root.deactivate(ctx));
    expectOk(await agents.save(root));
    expect(expectOk(await bootstrap.execute({ ...COMMAND, subject: 'second-subject' })).kind).toBe('CREATED');
    expect(await agents.countActivePlatformAdmins()).toBe(1);
  });

  it('does not take over an identity that already belongs to another agent: reports it and writes nothing', async () => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const other = expectOk(Agent.register({ displayName: 'Other' }, ctx));
    expectOk(other.linkIdentity({ provider: 'google', subject: 'seed-subject-1' }, ctx));
    expectOk(await agents.save(other));
    const events = agents.outbox.length;
    expect(expectOk(await bootstrap.execute(COMMAND)).kind).toBe('IDENTITY_TAKEN');
    expect(agents.outbox).toHaveLength(events);
    expect(await agents.countActivePlatformAdmins()).toBe(0);
  });

  it('rejects invalid data with a typed error', async () => {
    expectErr(await bootstrap.execute({ ...COMMAND, displayName: ' ' }), InvalidAgentDataError);
    expectErr(await bootstrap.execute({ ...COMMAND, provider: 'Not A Slug' }), InvalidAgentDataError);
    expect(agents.outbox).toEqual([]);
  });
});
