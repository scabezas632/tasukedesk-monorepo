import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidTicketDataError, RequesterConflictError } from '../../../ticketing/domain/ticketing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, DomainError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { ResolveContact } from '../../application/resolve-contact.js';
import { Company } from '../../domain/company.js';
import { Contact } from '../../domain/contact.js';
import { ContactAlreadyExistsError } from '../../domain/contact.errors.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { ContactsDirectory } from '../contacts-directory.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const KEY = '00000000-0000-7000-8000-0000000000a9';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const SERVICE: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: KEY, scopes: ['tickets:create'] };
const GHOST = '00000000-0000-7000-8000-0000000000ee';

/** What the contacts context offers ticketing (ADR-0032): the contact an API caller names, and what a ticket remembers of a contact. */
describe('ContactsDirectory', () => {
  let contacts: InMemoryContactRepository;
  let companies: InMemoryCompanyRepository;
  let directory: ContactsDirectory;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    contacts = new InMemoryContactRepository();
    companies = new InMemoryCompanyRepository();
    directory = new ContactsDirectory(new ResolveContact(contacts, companies, providers, new InMemoryUnitOfWork(), contexts, new FakeAppLogger()), contacts);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolve (steps 2 to 4 of the chain: an address and, when the caller gave one, a name)', () => {
    it('creates the contact on the first sight, with the name the caller gave, and finds the same one afterwards however the address is typed', async () => {
      const first = expectOk(await directory.resolve({ actor: SERVICE, requester: { email: ' Jane.Doe@ACME.example.com ', displayName: 'Jane Doe' }, correlationId: 'corr-1' }));
      const again = expectOk(await directory.resolve({ actor: SERVICE, requester: { email: 'jane.doe@acme.example.com', displayName: 'Somebody Else' } }));
      expect(again).toEqual(first);
      const stored = (await contacts.findById(first.contactId)).unwrap().toSnapshot();
      expect(stored).toMatchObject({ email: 'jane.doe@acme.example.com', displayName: 'Jane Doe', identities: [] }); // the API never updates a contact
      expect(contacts.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['contacts.contact-created', { type: 'SERVICE', id: KEY }, 'corr-1']]);
    });

    it('takes the local part of the address as the name when the caller gave none, and links the company that owns the domain', async () => {
      const acme = expectOk(Company.create({ name: 'Acme' }, seed));
      expectOk(acme.addDomain('acme.example.com', providers, seed));
      expectOk(await companies.save(acme));
      const { contactId } = expectOk(await directory.resolve({ actor: SERVICE, requester: { email: 'jane@acme.example.com' } }));
      expect((await contacts.findById(contactId)).unwrap().toSnapshot()).toMatchObject({ displayName: 'jane', companyId: acme.id });
    });

    it('tells the chain an authenticated sender, which clears a bounced-address flag of that address (ADR-0061 §8)', async () => {
      const { contactId } = expectOk(await directory.resolve({ actor: SERVICE, requester: { email: 'jane@acme.example.com' } }));
      const loaded = (await contacts.findById(contactId)).unwrap();
      loaded.flagBouncedAddress({ email: 'jane@acme.example.com', code: 'REJECTED', at: new Date('2020-01-01T00:00:00.000Z') }, seed);
      expectOk(await contacts.save(loaded));
      expectOk(await directory.resolve({ actor: SERVICE, requester: { email: 'jane@acme.example.com' } }));
      expect((await contacts.findById(contactId)).unwrap().toSnapshot().bouncedAddress).not.toBeNull();
      expectOk(await directory.resolve({ actor: SERVICE, requester: { email: 'jane@acme.example.com' }, senderAuthenticated: true }));
      expect((await contacts.findById(contactId)).unwrap().toSnapshot().bouncedAddress).toBeNull();
    });

    it('answers an address that is not one as invalid ticket data about the contact, writing nothing', async () => {
      expect(expectErr(await directory.resolve({ actor: SERVICE, requester: { email: 'jane' } }), InvalidTicketDataError).field).toBe('contact');
      expect(contacts.outbox).toEqual([]);
    });

    it.each([
      ['a duplicate that persisted', new ContactAlreadyExistsError('EMAIL')],
      ['a stale write that persisted', new ConcurrencyError('Contact', GHOST)],
    ])('answers %s as a conflict the caller may retry, with no personal data in it', async (_, failure) => {
      vi.spyOn(contacts, 'save').mockResolvedValue(Err(failure));
      const error = expectErr(await directory.resolve({ actor: SERVICE, requester: { email: 'jane.secret@acme.example.com', displayName: 'Jane Secret' } }), RequesterConflictError);
      expect(JSON.stringify([error.message, error.code])).not.toMatch(/jane|secret|acme/i);
    });
  });

  // A conflict tells the caller "retry": only a lost race is one. An error this directory does not know is a bug, and it must surface as
  // a fault that names it (the logs show it) instead of being passed off as something that a retry may fix.
  it('does not pass an error it does not know off as a retryable conflict: it surfaces as a fault that names it', async () => {
    class UnexpectedError extends DomainError {
      readonly code = 'UNEXPECTED';
      constructor() {
        super('Something nobody mapped');
      }
    }
    vi.spyOn(contacts, 'save').mockResolvedValue(Err(new UnexpectedError() as never));
    const fault = await directory.resolve({ actor: SERVICE, requester: { email: 'jane@acme.example.com' } }).catch((error: unknown) => error);
    expect(fault).toBeInstanceOf(Error);
    expect((fault as Error).message).toBe('The contacts directory does not map UnexpectedError');
    expect((fault as Error).cause).toBeInstanceOf(UnexpectedError);
  });

  describe('snapshotOf (what a ticket keeps of the contact when it is opened)', () => {
    it('answers the name, the address and the company as they are', async () => {
      const acme = expectOk(Company.create({ name: 'Acme' }, seed));
      expectOk(await companies.save(acme));
      const contact = expectOk(Contact.create({ email: 'jane@acme.example.com', displayName: 'Jane Doe', companyId: acme.id }, seed));
      expectOk(await contacts.save(contact));
      expect((await directory.snapshotOf(contact.id)).unwrap()).toEqual({ displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: acme.id });
    });

    it('says when their data are frozen, so that what they open is frozen when it ends (ADR-0191 §5)', async () => {
      const contact = expectOk(Contact.create({ email: 'jane@acme.example.com', displayName: 'Jane Doe' }, seed));
      contact.freeze(seed);
      expectOk(await contacts.save(contact));
      expect((await directory.snapshotOf(contact.id)).unwrap()).toEqual({ displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null, frozen: true });
    });

    it('answers a contact without a company with none, finds it whatever the letter case of its id, and answers None for an unknown contact or an id that is not one', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await contacts.save(Contact.fromSnapshot({ id, version: 0, email: 'jane@acme.example.com', displayName: 'Jane Doe', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null })));
      expect((await directory.snapshotOf(id.toUpperCase())).unwrap().companyId).toBeNull();
      expect((await directory.snapshotOf(GHOST)).isNone()).toBe(true);
      contacts.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.snapshotOf('jane')).isNone()).toBe(true);
    });
  });

  describe('addressBounceOf (what the ticket detail shows of a bounced address, ADR-0061 §8)', () => {
    const at = new Date('2026-10-16T09:30:00.000Z');

    it('answers the date and the code of the flag, and never the address it flagged', async () => {
      const contact = expectOk(Contact.create({ email: 'jane@acme.example.com', displayName: 'Jane Doe', companyId: null }, seed));
      expect(contact.flagBouncedAddress({ email: 'jane@acme.example.com', code: 'MAILBOX_FULL', at }, seed)).toEqual({ flagged: true });
      expectOk(await contacts.save(contact));
      const bounce = (await directory.addressBounceOf(contact.id.toUpperCase())).unwrap();
      expect(bounce).toEqual({ bouncedAt: at, code: 'MAILBOX_FULL' });
      expect(JSON.stringify(bounce)).not.toContain('jane@acme.example.com');
    });

    it('answers None for a contact without a flag, an unknown contact and an id that is not one', async () => {
      const contact = expectOk(Contact.create({ email: 'jane@acme.example.com', displayName: 'Jane Doe', companyId: null }, seed));
      expectOk(await contacts.save(contact));
      expect((await directory.addressBounceOf(contact.id)).isNone()).toBe(true);
      expect((await directory.addressBounceOf(GHOST)).isNone()).toBe(true);
      expect((await directory.addressBounceOf('jane')).isNone()).toBe(true);
    });
  });
});
