import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Contact } from '../../domain/contact.js';
import { ContactsFreezer } from '../contacts-freezer.js';

const NOW = new Date('2027-03-10T15:00:00.000Z');
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';

/** ADR-0191 §5: freezes the contact of a person, for the privacy context. */
describe('ContactsFreezer', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: officer });
  let contacts: InMemoryContactRepository;
  let freezer: ContactsFreezer;
  let ana: string;
  let anaAtHome: string;

  beforeEach(async () => {
    contacts = new InMemoryContactRepository();
    freezer = new ContactsFreezer(contacts);
    const add = async (email: string) => {
      const contact = expectOk(Contact.create({ email, displayName: 'Ana' }, ctx));
      expectOk(await contacts.save(contact));
      return contact.id;
    };
    [ana, anaAtHome] = [await add('ana@example.test'), await add('anita@home.test')];
  });
  const frozenAt = async (id: string) => (await contacts.findById(id)).unwrap().toSnapshot().frozenAt;

  it('freezes each one, leaves as it is the one that was, and passes over who is not there any more', async () => {
    expectOk(await freezer.freezeContacts([ana, UNKNOWN, anaAtHome], ctx));
    expect([await frozenAt(ana), await frozenAt(anaAtHome)]).toEqual([NOW, NOW]);
    const versions = contacts.snapshots().map(({ version }) => version);
    expectOk(await freezer.freezeContacts([ana, anaAtHome], ctx));
    expect(contacts.snapshots().map(({ version }) => version)).toEqual(versions);
  });

  it('unfreezes one, and says whether it was frozen', async () => {
    expectOk(await freezer.freezeContacts([ana], ctx));
    expect(expectOk(await freezer.unfreezeContact(ana, ctx))).toBe(true);
    expect(await frozenAt(ana)).toBeNull();
    for (const id of [ana, UNKNOWN]) expect(expectOk(await freezer.unfreezeContact(id, ctx))).toBe(false);
  });

  it('says that somebody changed one at the same time', async () => {
    contacts.save = (contact) => Promise.resolve(Err(new ConcurrencyError('Contact', contact.id)));
    expect((await freezer.freezeContacts([ana], ctx)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
  });
});
