import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { ResolveContact } from '../src/contacts/application/resolve-contact.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const SYSTEM: ActorRef = { type: 'SYSTEM', reason: 'contact-authentication' };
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
    testApp = await createTestApp({ clock: new FakeClock(), ids: new FakeIdGenerator() });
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
