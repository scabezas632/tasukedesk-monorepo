import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryContactReader } from '../../../../test/in-memory/in-memory-contact.reader.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Contact } from '../../domain/contact.js';
import { ContactsParticipantDirectory } from '../participant-contacts.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';

describe('ContactsParticipantDirectory (ADR-0127 §1: naming the participants of a ticket)', () => {
  let repository: InMemoryContactRepository;
  let reader: InMemoryContactReader;
  let directory: ContactsParticipantDirectory;
  const ids = new FakeIdGenerator();

  const seed = async (email: string, displayName: string, knownIn: readonly string[]): Promise<string> => {
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const contact = expectOk(Contact.create({ email, displayName, companyId: null }, ctx));
    expectOk(await repository.save(contact));
    for (const productId of knownIn) await reader.markKnownIn(contact.id, productId);
    return contact.id;
  };

  beforeEach(() => {
    repository = new InMemoryContactRepository();
    reader = new InMemoryContactReader(repository);
    directory = new ContactsParticipantDirectory(reader);
  });

  it('names the addresses that are contacts known in the product, under the address as the ticket keeps it, in the order asked', async () => {
    const bob = await seed('bob@acme.example.com', 'Bob Stone', [PRODUCT]);
    const ana = await seed('ana@acme.example.com', 'Ana Ruiz', [OTHER_PRODUCT, PRODUCT]);

    expect(await directory.contactsByAddresses(['ana@acme.example.com', 'carol@supplier.example.org', 'bob@acme.example.com'], PRODUCT)).toEqual([
      { address: 'ana@acme.example.com', contactId: ana, displayName: 'Ana Ruiz' },
      { address: 'bob@acme.example.com', contactId: bob, displayName: 'Bob Stone' },
    ]);
  });

  it('never names a contact the product does not know (ADR-0057 §2): their name and their page are not revealed through a ticket', async () => {
    await seed('bob@acme.example.com', 'Bob Stone', [OTHER_PRODUCT]);
    await seed('eve@acme.example.com', 'Eve', []);

    expect(await directory.contactsByAddresses(['bob@acme.example.com', 'eve@acme.example.com'], PRODUCT)).toEqual([]);
  });

  it('does not name a contact whose data are frozen: the address stays, which is of that other ticket (ADR-0191 §5)', async () => {
    const bob = (await repository.findById(await seed('bob@acme.example.com', 'Bob Stone', [PRODUCT]))).unwrap();
    bob.freeze(contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await repository.save(bob));

    expect(await directory.contactsByAddresses(['bob@acme.example.com'], PRODUCT)).toEqual([]);
    expect(await directory.namesOf(['bob@acme.example.com'])).toEqual(new Map([['bob@acme.example.com', 'Bob Stone']]));
  });

  it('names every contact by its address for who takes them out of a text, whatever products know them and however many they are (ADR-0191 §3)', async () => {
    await seed('bob@acme.example.com', 'Bob Stone', [OTHER_PRODUCT]);
    await seed('eve@acme.example.com', 'Eve', []);
    const many = Array.from({ length: 60 }, (_, i) => `nobody${i}@acme.example.com`);

    expect(await directory.namesOf(['bob@acme.example.com', ...many, 'eve@acme.example.com', 'not an address'])).toEqual(new Map([['bob@acme.example.com', 'Bob Stone'], ['eve@acme.example.com', 'Eve']]));
    expect(await directory.namesOf([])).toEqual(new Map());
  });

  it('answers nothing for no address', async () => {
    expect(await directory.contactsByAddresses([], PRODUCT)).toEqual([]);
  });
});
