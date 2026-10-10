import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { InvalidEnvironmentError } from '../src/config/env.js';
import { ActorRefAssembler } from '../src/identity/application/actor-ref.assembler.js';
import { BootstrapTenantAdmin } from '../src/identity/application/bootstrap-tenant-admin.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentByIdentityQuery } from '../src/identity/application/ports/agent-by-identity.query.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { LastTenantAdminError } from '../src/identity/domain/identity.errors.js';
import { AGENT_BY_IDENTITY_QUERY } from '../src/identity/identity.tokens.js';
import { BootstrapAdminSeeder } from '../src/identity/infrastructure/bootstrap-admin.seeder.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const SECRET_SUBJECT = 'subject-must-never-leak';
const SECRET_EMAIL = 'ada.lovelace@example.test';
const SEED = { provider: 'google', subject: 'seed-subject-must-never-leak', displayName: 'Seed Admin', email: 'seed.admin@example.test' } as const;
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

describe('identity through the app', () => {
  let testApp: TestApp;
  let dispatcher: InProcessEventDispatcher;
  let connection: Connection;
  let audit: AuditEntryRepository;

  beforeAll(async () => {
    // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
    testApp = await createTestApp({ clock: new FakeClock(new Date('2036-01-01T00:00:00.000Z')), ids: new FakeIdGenerator() });
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand: deterministic
    connection = testApp.get<Connection>(MONGO_CONNECTION);
    audit = testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
    await clearDirectory(testApp); // the identities of the agents just deleted (ADR-0030 §3)
  });

  it('audits identity events with allowlisted facts only: no e-mail, no subject, no name', async () => {
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada Lovelace', email: SECRET_EMAIL }));
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: SECRET_SUBJECT }));
    await dispatcher.drain();

    const entries = await audit.listByAggregate('Agent', agentId);
    expect(entries.map((e) => [e.eventType, e.facts])).toEqual([
      ['identity.agent-registered', { agentId, platformAdmin: false }],
      ['identity.identity-linked', { agentId, provider: 'google' }],
    ]);
    expect(entries.every((e) => e.actor.type === 'AGENT' && e.actor.id === admin.agentId)).toBe(true);
    const everything = JSON.stringify([entries, await connection.collection('outbox').find().toArray()]);
    expect(everything).not.toMatch(new RegExp(`${SECRET_SUBJECT}|ada\\.lovelace|Ada Lovelace`));
    // The personal data lives in the aggregate only.
    expect(await connection.collection('agents').countDocuments({ email: SECRET_EMAIL })).toBe(1);
  });

  it('resolves an active agent by identity and assembles its ActorRef, with no teams until slice 5', async () => {
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada' }));
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: SECRET_SUBJECT }));
    const access = (await testApp.get<AgentByIdentityQuery>(AGENT_BY_IDENTITY_QUERY).findActive('google', SECRET_SUBJECT)).unwrap();
    const actor = (await testApp.get(ActorRefAssembler).forActiveAccess(access, TEST_TENANT_ID)).unwrap();
    expect(actor).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
  });

  it('protects the last active platform admin inside the real transaction', async () => {
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Root' }));
    expectOk(await testApp.get(SetTenantAdmin).execute({ actor: admin, agentId, tenantAdmin: true }));
    expectErr(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId }), LastTenantAdminError);
    expectErr(await testApp.get(SetTenantAdmin).execute({ actor: admin, agentId, tenantAdmin: false }), LastTenantAdminError);
    expect(await connection.collection('agents').countDocuments({ active: true, tenantAdmin: true })).toBe(1);
  });

  it('seeds no admin when the bootstrap is not configured', async () => {
    await testApp.get(BootstrapAdminSeeder).onApplicationBootstrap();
    expect(await connection.collection('agents').countDocuments()).toBe(0);
  });
});

describe('first platform admin bootstrap', () => {
  let testApp: TestApp;
  let dispatcher: InProcessEventDispatcher;
  let connection: Connection;

  beforeAll(async () => {
    // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
    testApp = await createTestApp({ clock: new FakeClock(new Date('2036-01-01T00:00:00.000Z')), ids: new FakeIdGenerator(), bootstrapAdmin: SEED });
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    connection = testApp.get<Connection>(MONGO_CONNECTION);
  });
  afterAll(async () => {
    await testApp.close();
  });

  it('creates the admin at boot, linked and active, audited as SYSTEM without personal data', async () => {
    const access = (await testApp.get<AgentByIdentityQuery>(AGENT_BY_IDENTITY_QUERY).findActive(SEED.provider, SEED.subject)).unwrap();
    expect(access).toMatchObject({ tenantAdmin: true, memberships: [] });

    await dispatcher.stop();
    await dispatcher.drain();
    const entries = await testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY).listByAggregate('Agent', access.agentId);
    expect(entries.map((e) => [e.eventType, e.actor])).toEqual([
      ['identity.agent-registered', { type: 'SYSTEM', id: 'bootstrap-admin' }],
      ['identity.identity-linked', { type: 'SYSTEM', id: 'bootstrap-admin' }],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/seed-subject|seed\.admin|Seed Admin/);
  });

  it('is idempotent: another boot, or another run of the use case, creates nothing', async () => {
    await testApp.get(BootstrapAdminSeeder).onApplicationBootstrap();
    expect(expectOk(await testApp.get(BootstrapTenantAdmin).execute({ ...SEED, tenantId: TEST_TENANT_ID })).kind).toBe('ALREADY_PRESENT');
    expect(await connection.collection('agents').countDocuments()).toBe(1);
  });

  describe('configuration failures stop the boot, naming variables and never values', () => {
    const names = ['BOOTSTRAP_ADMIN_PROVIDER', 'BOOTSTRAP_ADMIN_SUBJECT', 'BOOTSTRAP_ADMIN_NAME', 'BOOTSTRAP_ADMIN_EMAIL', 'MONGODB_URI'] as const;
    const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    beforeEach(() => {
      for (const name of names) delete process.env[name];
      process.env['MONGODB_URI'] = 'mongodb://localhost:1/unused';
    });
    afterEach(() => {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    });

    it('fails when only some variables are set', async () => {
      process.env['BOOTSTRAP_ADMIN_PROVIDER'] = 'google';
      process.env['BOOTSTRAP_ADMIN_SUBJECT'] = 'partial-subject-value';
      const error = await Test.createTestingModule({ imports: [AppModule] }).compile().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidEnvironmentError);
      expect((error as InvalidEnvironmentError).variables).toEqual(['BOOTSTRAP_ADMIN_NAME']);
      expect((error as InvalidEnvironmentError).message).not.toContain('partial-subject-value');
    });
  });
});
