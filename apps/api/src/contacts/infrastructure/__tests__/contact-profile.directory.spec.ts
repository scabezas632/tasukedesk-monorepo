import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Contact } from '../../domain/contact.js';
import { ContactProfileDirectory } from '../contact-profile.directory.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const SECRET_EMAIL = 'canary.contact@acme.example.com';

/** What the contacts context offers identity (`GET /v1/me`): the customer's own name, and nothing else. */
describe('ContactProfileDirectory', () => {
  let contacts: InMemoryContactRepository;
  let directory: ContactProfileDirectory;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });

  beforeEach(() => {
    contacts = new InMemoryContactRepository();
    directory = new ContactProfileDirectory(contacts);
  });
  const stored = async (): Promise<string> => {
    const contact = expectOk(Contact.create({ email: SECRET_EMAIL, displayName: 'Jane Doe' }, ctx));
    expectOk(await contacts.save(contact));
    return contact.id;
  };

  it('answers the name of the contact, and only that', async () => {
    const id = await stored();
    expect((await directory.displayNameOf(id)).unwrap()).toBe('Jane Doe');
  });

  it('finds the contact by any spelling of its id', async () => {
    const id = '00000000-0000-7000-8000-00000000abcd';
    const contact = Contact.fromSnapshot({ id, version: 0, email: SECRET_EMAIL, displayName: 'Jane Doe', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null });
    expectOk(await contacts.save(contact));
    expect((await directory.displayNameOf(id.toUpperCase())).unwrap()).toBe('Jane Doe');
  });

  it.each([['a contact that does not exist', '00000000-0000-7000-8000-0000000000ee'], ['text that is not an id', 'jane@acme.example.com'], ['an empty id', '']])('answers nothing for %s, without asking the store when it is not an id', async (_, id) => {
    const asked = vi.spyOn(contacts, 'findById');
    expect((await directory.displayNameOf(id)).isNone()).toBe(true);
    if (id.includes('0000-0000-7000')) expect(asked).toHaveBeenCalledTimes(1);
    else expect(asked).not.toHaveBeenCalled(); // BSON UUIDs would throw on it
  });
});
