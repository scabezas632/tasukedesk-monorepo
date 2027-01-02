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
import { ContactAlreadyExistsError } from '../../domain/contact.errors.js';
import { Contact } from '../../domain/contact.js';
import type { ContactSnapshot } from '../../domain/contact.js';
import { ContactsCorrector } from '../contacts-corrector.js';

const NOW = new Date('2027-03-10T15:00:00.000Z');
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const [UNKNOWN, IBIS, LEX, GONE, GROUP] = ['e1', 'a1', 'a2', 'a3', 'b1'].map((end) => `019a0000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];

/** ADR-0191 §5: corrects the name or the address of a contact, for the privacy context. */
describe('ContactsCorrector', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: officer });
  let contacts: InMemoryContactRepository;
  let corrector: ContactsCorrector;
  let ana: string;
  let eva: string;

  beforeEach(async () => {
    contacts = new InMemoryContactRepository();
    corrector = new ContactsCorrector(contacts, {
      products: { page: ({ productIds }) => Promise.resolve([{ id: IBIS, name: 'IBIS' }, { id: LEX, name: 'Lex' }].filter(({ id }) => productIds?.includes(id) === true) as never) },
      groups: { findAll: () => Promise.resolve([{ id: GROUP, name: 'Construction' }] as never) },
    });
    const add = async (email: string, over: Partial<ContactSnapshot> = {}) => {
      const contact = expectOk(Contact.create({ email, displayName: 'Ana Roja' }, ctx));
      expectOk(await contacts.save(Contact.fromSnapshot({ ...contact.toSnapshot(), ...over })));
      return contact.id;
    };
    const identities = [LEX, IBIS, IBIS, GONE].map((productId, n) => ({ productId, externalUserId: `u-${n}` }));
    [ana, eva] = [await add('ana@exmaple.test', { identities, groupIdentities: [{ groupId: GROUP, externalUserId: 'u-1' }] }), await add('eva@example.test')];
  });
  const details = async (id: string) => {
    const { email, displayName } = (await contacts.findById(id)).unwrap().toSnapshot();
    return [displayName, email];
  };

  it('corrects what is given, as a contact keeps it, and says what was there', async () => {
    expect(expectOk(await corrector.correct(ana, { displayName: ' Ana Rojas ', email: 'Ana@Example.test' }, ctx))).toEqual({ changed: ['NAME', 'EMAIL'], displayName: 'Ana Rojas', email: 'ana@example.test', previousEmail: 'ana@exmaple.test' });
    expect(await details(ana)).toEqual(['Ana Rojas', 'ana@example.test']);
    expect(expectOk(await corrector.correct(ana, { displayName: 'Ana Rojas' }, ctx))).toEqual({ changed: [], displayName: 'Ana Rojas', email: 'ana@example.test', previousEmail: 'ana@example.test' });
  });

  it('refuses the address of somebody else, also one that they took at the same time', async () => {
    expect((await corrector.correct(ana, { email: 'EVA@example.test' }, ctx)).unwrapErr()).toMatchObject({ code: 'PERSONAL_DATA_ADDRESS_TAKEN' });
    expect(await details(ana)).toEqual(['Ana Roja', 'ana@exmaple.test']);
    contacts.save = () => Promise.resolve(Err(new ContactAlreadyExistsError('EMAIL')));
    expect((await corrector.correct(eva, { email: 'new@example.test' }, ctx)).unwrapErr()).toMatchObject({ code: 'PERSONAL_DATA_ADDRESS_TAKEN' });
    contacts.save = (contact) => Promise.resolve(Err(new ConcurrencyError('Contact', contact.id)));
    expect((await corrector.correct(eva, { displayName: 'Eva' }, ctx)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
  });

  it('says what cannot be, and who is not there any more', async () => {
    expect((await corrector.correct(ana, { email: 'not an address' }, ctx)).unwrapErr()).toMatchObject({ field: 'email' });
    expect((await corrector.correct(ana, { displayName: '  ' }, ctx)).unwrapErr()).toMatchObject({ field: 'name' });
    expect((await corrector.correct(UNKNOWN, { displayName: 'Ana' }, ctx)).unwrapErr()).toMatchObject({ field: 'contactId' });
  });

  it('says which products and groups sign them in, by name and each once', async () => {
    expect([...(await corrector.comeFrom([ana, eva, UNKNOWN]))]).toEqual([[ana, ['Construction', 'IBIS', 'Lex']], [eva, []]]);
  });
});
