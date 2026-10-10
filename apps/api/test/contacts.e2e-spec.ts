import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { AddCompanyDomain } from '../src/contacts/application/add-company-domain.js';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { LinkContactToCompany } from '../src/contacts/application/link-contact-to-company.js';
import { ResolveContact } from '../src/contacts/application/resolve-contact.js';
import { ContactAdministrationNotAllowedError } from '../src/contacts/domain/contact.errors.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contact-authentication' };
const PLATFORM_ADMIN = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const CANARY_EMAIL = 'canary-1@example.test';
const CANARY_NAME = 'Canary Person';
const CANARY_USER = 'canary-user-id-7';

/** The contacts context through the real AppModule: the chain, its events, the outbox contracts and the audit trail (golden rule 7). */
describe('contacts through the app', () => {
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
    await Promise.all(['contacts', 'companies', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
  });

  it('resolves a customer, records the events under the contracts and audits them without any personal data', async () => {
    const { contactId, created } = expectOk(
      await testApp.get(ResolveContact).execute({
        actor: SYSTEM,
        systemUser: { productId: PRODUCT, externalUserId: CANARY_USER, email: CANARY_EMAIL, displayName: CANARY_NAME },
      }),
    );
    expect(created).toBe(true);
    await dispatcher.drain();

    const entries = await audit.listByAggregate('Contact', contactId);
    expect(entries.map((e) => [e.eventType, e.actor, e.facts])).toEqual([
      ['contacts.contact-created', { type: 'SYSTEM', id: 'contact-authentication' }, { contactId, companyId: null }],
      ['contacts.contact-identity-linked', { type: 'SYSTEM', id: 'contact-authentication' }, { contactId, productId: PRODUCT }],
    ]);
    const everything = JSON.stringify([entries, await connection.collection('outbox').find({}).toArray()]);
    for (const secret of [CANARY_EMAIL, CANARY_NAME, CANARY_USER, 'canary-1']) expect(everything).not.toContain(secret);
  });

  it('registers a company with a domain through the use cases and finds it from the address of a contact, audited by ids and domain', async () => {
    const { companyId } = expectOk(await testApp.get(CreateCompany).execute({ actor: PLATFORM_ADMIN, name: 'Acme Construcciones' }));
    expectOk(await testApp.get(AddCompanyDomain).execute({ actor: PLATFORM_ADMIN, companyId, domain: 'ACME.example.com' }));
    const resolved = expectOk(await testApp.get(ResolveContact).execute({ actor: SYSTEM, email: 'someone@acme.example.com', displayName: CANARY_NAME }));
    expect(resolved.companyId).toBe(companyId);
    expect(expectOk(await testApp.get(ResolveContact).execute({ actor: SYSTEM, email: 'someone@gmail.com' })).companyId).toBeNull();
    await dispatcher.drain();

    const entries = await audit.listByAggregate('Company', companyId);
    expect(entries.map((e) => [e.eventType, e.actor, e.facts])).toEqual([
      ['contacts.company-created', { type: 'AGENT', id: PLATFORM_ADMIN.agentId }, { companyId }],
      ['contacts.company-domain-added', { type: 'AGENT', id: PLATFORM_ADMIN.agentId }, { companyId, domain: 'acme.example.com' }],
    ]);
    expect(JSON.stringify(entries)).not.toContain('Acme Construcciones');
  });

  it('links a contact known to a product to a company, as the admin of that product only', async () => {
    const { companyId } = expectOk(await testApp.get(CreateCompany).execute({ actor: PLATFORM_ADMIN, name: 'Acme' }));
    const { contactId } = expectOk(
      await testApp.get(ResolveContact).execute({ actor: SYSTEM, systemUser: { productId: PRODUCT, externalUserId: CANARY_USER, email: CANARY_EMAIL, displayName: CANARY_NAME } }),
    );
    const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
    expectErr(await testApp.get(LinkContactToCompany).execute({ actor: PLATFORM_ADMIN, productId: PRODUCT, contactId, companyId }), ContactAdministrationNotAllowedError);
    expectOk(await testApp.get(LinkContactToCompany).execute({ actor: adminOf(PRODUCT), productId: PRODUCT, contactId, companyId }));
    expect(expectOk(await testApp.get(ResolveContact).execute({ actor: SYSTEM, systemUser: { productId: PRODUCT, externalUserId: CANARY_USER, email: CANARY_EMAIL, displayName: CANARY_NAME } })).companyId).toBe(companyId);
  });

  it('is idempotent: the same customer again is the same contact and writes nothing', async () => {
    const claims = { productId: PRODUCT, externalUserId: CANARY_USER, email: CANARY_EMAIL, displayName: CANARY_NAME };
    const first = expectOk(await testApp.get(ResolveContact).execute({ actor: SYSTEM, systemUser: claims }));
    await dispatcher.drain();
    const outboxRows = await connection.collection('outbox').countDocuments({});
    const again = expectOk(await testApp.get(ResolveContact).execute({ actor: SYSTEM, systemUser: claims }));
    expect(again).toEqual({ contactId: first.contactId, companyId: null, created: false });
    expect(await connection.collection('outbox').countDocuments({})).toBe(outboxRows);
  });
});
