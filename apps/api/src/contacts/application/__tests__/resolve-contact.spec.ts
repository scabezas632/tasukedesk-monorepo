import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Company } from '../../domain/company.js';
import { Contact } from '../../domain/contact.js';
import { ContactAlreadyExistsError, InvalidContactDataError } from '../../domain/contact.errors.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { ResolveContact } from '../resolve-contact.js';
import type { ResolveContactCommand } from '../resolve-contact.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contact-authentication' };
const JANE = 'jane.doe@acme.example.com';

describe('ResolveContact (the ContactResolver chain of docs/03)', () => {
  let contacts: InMemoryContactRepository;
  let companies: InMemoryCompanyRepository;
  let resolve: ResolveContact;
  let logger: FakeAppLogger;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    contacts = new InMemoryContactRepository();
    companies = new InMemoryCompanyRepository();
    logger = new FakeAppLogger();
    resolve = new ResolveContact(contacts, companies, providers, new InMemoryUnitOfWork(), contexts, logger);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const aCompany = async (name: string, ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, seed));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, seed));
    expectOk(await companies.save(company));
    return company.id;
  };
  type ProductClaims = Extract<NonNullable<ResolveContactCommand['systemUser']>, { productId: string }>;
  const claims = (override: Partial<ProductClaims> = {}): ProductClaims => ({
    productId: PRODUCT,
    externalUserId: 'user-4711',
    email: JANE,
    displayName: 'Jane Doe',
    ...override,
  });
  const fromToken = (override: Partial<ProductClaims> = {}, extra: Partial<ResolveContactCommand> = {}) =>
    resolve.execute({ actor: SYSTEM, systemUser: claims(override), ...extra });
  const fromEmail = (email: string, displayName?: string) => resolve.execute({ actor: SYSTEM, email, ...(displayName === undefined ? {} : { displayName }) });
  const snapshotOf = async (id: string) => (await contacts.findById(id)).unwrap().toSnapshot();
  const eventTypes = () => contacts.outbox.map((e) => e.type);

  describe('step 1: the system user identified by the signed token of a product (ADR-0023)', () => {
    it('creates the contact from the claims on the first sight, with the identity linked, and answers its id', async () => {
      const result = expectOk(await fromToken({}, { correlationId: 'corr-1' }));
      expect(result).toEqual({ contactId: expect.any(String), companyId: null, created: true });
      expect(await snapshotOf(result.contactId)).toMatchObject({ email: JANE, displayName: 'Jane Doe', companyId: null, identities: [{ productId: PRODUCT, externalUserId: 'user-4711' }] });
      expect(contacts.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([
        ['contacts.contact-created', { type: 'SYSTEM', id: 'contact-authentication' }, 'corr-1'],
        ['contacts.contact-identity-linked', { type: 'SYSTEM', id: 'contact-authentication' }, 'corr-1'],
      ]);
    });

    it('finds the same contact every other time and writes nothing when the claims did not change', async () => {
      const first = expectOk(await fromToken());
      contacts.outbox.length = 0;
      const again = expectOk(await fromToken());
      expect(again).toEqual({ contactId: first.contactId, companyId: null, created: false });
      expect(contacts.outbox).toEqual([]);
      expect((await snapshotOf(first.contactId)).version).toBe(1); // not saved again
    });

    it('notes that they were here, at most once a day (ADR-0191 §6)', async () => {
      const day = (n: number, ms = 0) => new Date(Date.UTC(2026, 0, 1 + n) + ms);
      const at = (now: Date) => new ResolveContact(contacts, companies, providers, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(now), new FakeIdGenerator()), logger);
      const { contactId } = expectOk(await fromToken());
      expect(await snapshotOf(contactId)).toMatchObject({ lastActivityAt: day(0), version: 1 });
      contacts.outbox.length = 0;
      expectOk(await at(day(1, -1)).execute({ actor: SYSTEM, systemUser: claims() }));
      expect((await snapshotOf(contactId)).version).toBe(1);
      expectOk(await at(day(1)).execute({ actor: SYSTEM, systemUser: claims() }));
      expectOk(await at(day(1, 1)).execute({ actor: SYSTEM, email: JANE }));
      expect(await snapshotOf(contactId)).toMatchObject({ lastActivityAt: day(1), version: 2 });
      expectOk(await at(day(3)).execute({ actor: SYSTEM, email: JANE })); // an e-mail too
      expect(await snapshotOf(contactId)).toMatchObject({ lastActivityAt: day(3), version: 3 });
      expect(contacts.outbox).toEqual([]);
    });

    it('updates the address and the name when the product says they changed, recording only that', async () => {
      const first = expectOk(await fromToken());
      contacts.outbox.length = 0;
      expectOk(await fromToken({ email: 'jane.new@acme.example.com', displayName: 'Jane D.' }));
      expect(await snapshotOf(first.contactId)).toMatchObject({ email: 'jane.new@acme.example.com', displayName: 'Jane D.' });
      expect(contacts.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.contact-details-changed', { contactId: first.contactId }]]);
    });

    it('keeps the old address, and does not merge, when the new one already belongs to another contact', async () => {
      const mine = expectOk(await fromToken());
      const other = expectOk(await fromEmail('taken@acme.example.com'));
      expectOk(await fromToken({ email: 'taken@acme.example.com', displayName: 'Jane D.' }));
      expect(await snapshotOf(mine.contactId)).toMatchObject({ email: JANE, displayName: 'Jane D.' }); // the name still follows the claims
      expect((await snapshotOf(other.contactId)).identities).toEqual([]); // and the other contact was not touched
    });

    it('adopts the contact already known by that address and links the identity to it (step 2 follows step 1)', async () => {
      const byEmail = expectOk(await fromEmail('JANE.DOE@acme.example.com', 'Jane from a signature'));
      const byToken = expectOk(await fromToken());
      expect(byToken).toEqual({ contactId: byEmail.contactId, companyId: null, created: false });
      expect(await snapshotOf(byEmail.contactId)).toMatchObject({ displayName: 'Jane Doe', identities: [{ productId: PRODUCT, externalUserId: 'user-4711' }] });
      expect(eventTypes()).toEqual(['contacts.contact-created', 'contacts.contact-identity-linked', 'contacts.contact-details-changed']);
    });

    it('trusts the identity over the address: the contact of the identity wins and the one of the address stays as it is', async () => {
      const first = expectOk(await fromToken({ externalUserId: 'u-1', email: 'one@acme.example.com' }));
      const second = expectOk(await fromEmail('two@acme.example.com'));
      const result = expectOk(await fromToken({ externalUserId: 'u-1', email: 'two@acme.example.com' }));
      expect(result.contactId).toBe(first.contactId);
      expect((await snapshotOf(second.contactId)).identities).toEqual([]);
    });

    it('keeps the contacts of two products apart when their users have the same external id', async () => {
      const a = expectOk(await fromToken({ productId: PRODUCT, externalUserId: 'u-1', email: 'a@acme.example.com' }));
      const b = expectOk(await fromToken({ productId: OTHER_PRODUCT, externalUserId: 'u-1', email: 'b@acme.example.com' }));
      expect(a.contactId).not.toBe(b.contactId);
    });

    it('links the company named in the claims when it exists, and never creates one from a claim', async () => {
      const acme = await aCompany('Acme Construcciones');
      const known = expectOk(await fromToken({ companyName: ' ACME construcciones ' }));
      expect(known.companyId).toBe(acme);
      const unknown = expectOk(await fromToken({ externalUserId: 'u-2', email: 'x@other.example.com', companyName: 'Nobody S.A.' }));
      expect(unknown.companyId).toBeNull();
      expect((await companies.findByName('Nobody S.A.')).isNone()).toBe(true);
    });

    it('says that the claims name a company it does not know, whatever company the contact has', async () => {
      const [acme, byDomain] = [await aCompany('Acme Construcciones'), await aCompany('By Domain', 'other.example.com')];
      const first = expectOk(await fromToken({ companyName: 'Acme Construcciones' }));
      expect(first).toEqual({ contactId: expect.any(String), companyId: acme, created: true });
      expect(expectOk(await fromToken({ companyName: 'Nobody S.A.' }))).toEqual({ contactId: first.contactId, companyId: acme, created: false, claimedCompanyUnknown: true });
      expect(expectOk(await fromToken({ externalUserId: 'u-2', email: 'x@other.example.com', companyName: 'Nobody S.A.' }))).toEqual({ contactId: expect.any(String), companyId: byDomain, created: true, claimedCompanyUnknown: true });
      expect(expectOk(await fromToken())).toEqual({ contactId: first.contactId, companyId: acme, created: false }); // the claims name none
    });

    it('lets the company of the claims win over the one of the domain, and moves a linked contact when the product says so', async () => {
      const byDomain = await aCompany('By Domain', 'acme.example.com');
      const byName = await aCompany('By Name');
      const first = expectOk(await fromToken());
      expect(first.companyId).toBe(byDomain);
      contacts.outbox.length = 0;
      const moved = expectOk(await fromToken({ companyName: 'By Name' }));
      expect(moved.companyId).toBe(byName);
      expect(contacts.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.contact-company-changed', { contactId: first.contactId, from: byDomain, to: byName, reason: 'COMPANY_CLAIM' }]]);
    });
  });

  // ADR-0116 §3: a customer of a group's widget is identified by (groupId, sub); the rest of the chain (address, company domain) is the same.
  describe('step 1 for a group: the system user identified by the signed token of a product group (ADR-0116 §3)', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000ee';
    const groupClaims = { groupId: GROUP, externalUserId: 'user-4711', email: JANE, displayName: 'Jane Doe' };
    const fromGroup = (override: Partial<typeof groupClaims> = {}) => resolve.execute({ actor: SYSTEM, systemUser: { ...groupClaims, ...override } });

    it('creates the contact with the group identity, finds it again by it, and gives it no product identity', async () => {
      const created = expectOk(await fromGroup());
      expect(created.created).toBe(true);
      const contact = (await contacts.findByGroupIdentity({ groupId: GROUP, externalUserId: 'user-4711' })).unwrap();
      expect(contact.id).toBe(created.contactId);
      expect(contact.toSnapshot().identities).toEqual([]);
      expect(expectOk(await fromGroup({ email: 'jane.new@acme.example.com' }))).toEqual({ contactId: created.contactId, companyId: null, created: false });
    });

    it('is the same contact as the one the product widget made, when they share the address: the group identity is linked to it', async () => {
      const fromProduct = expectOk(await fromToken());
      const viaGroup = expectOk(await fromGroup({ externalUserId: 'portal-user' }));
      expect(viaGroup).toEqual({ contactId: fromProduct.contactId, companyId: null, created: false });
      const contact = (await contacts.findById(fromProduct.contactId)).unwrap();
      expect(contact.hasGroupIdentity({ groupId: GROUP, externalUserId: 'portal-user' })).toBe(true);
      expect(contact.hasIdentity({ productId: PRODUCT, externalUserId: 'user-4711' })).toBe(true);
    });

    it('finds the company by the domain of the address, as for a product', async () => {
      const companyId = await aCompany('Acme', 'acme.example.com');
      expect(expectOk(await fromGroup()).companyId).toBe(companyId);
    });

    it('accepts any spelling of the group id and refuses one that is not an id', async () => {
      const created = expectOk(await fromGroup({ groupId: GROUP.toUpperCase() }));
      expect((await contacts.findByGroupIdentity({ groupId: GROUP, externalUserId: 'user-4711' })).unwrap().id).toBe(created.contactId);
      expect(expectErr(await fromGroup({ groupId: 'portal' }), InvalidContactDataError).field).toBe('identity');
    });
  });

  describe('what a resolution that finds nothing to change does, and what it does not let block a sign in', () => {
    // Runs on every authenticated request of a customer: it must settle, not write the same link again.
    it('writes nothing when the company the claims name is the one the contact already has, however the name is spelled', async () => {
      const acme = await aCompany('Acme Construcciones');
      const first = expectOk(await fromToken({ companyName: 'Acme Construcciones' }));
      expect(first.companyId).toBe(acme);
      contacts.outbox.length = 0;
      const again = expectOk(await fromToken({ companyName: ' ACME construcciones ' }));
      expect(again).toEqual({ contactId: first.contactId, companyId: acme, created: false });
      expect(contacts.outbox).toEqual([]);
      expect((await snapshotOf(first.contactId)).version).toBe(1); // not saved again
    });

    // A contact holds at most 20 external identities. The 21st account of a person is not a reason to refuse them: the address
    // already identifies the contact (step 2), the identity just is not remembered.
    it('adopts the contact by address even when it cannot take one more identity: the sign in is not blocked', async () => {
      const crowded = expectOk(Contact.create({ email: JANE, displayName: 'Jane Doe', identity: { productId: PRODUCT, externalUserId: 'old-0' } }, seed));
      for (let i = 1; i < 20; i += 1) expectOk(crowded.linkIdentity({ productId: PRODUCT, externalUserId: `old-${i}` }, seed));
      expectOk(await contacts.save(crowded));
      contacts.outbox.length = 0;
      const result = expectOk(await fromToken({ externalUserId: 'the-21st-account' }));
      expect(result).toEqual({ contactId: crowded.id, companyId: null, created: false });
      const stored = await snapshotOf(crowded.id);
      expect(stored.identities).toHaveLength(20); // the limit holds
      expect(stored.identities.map((i) => i.externalUserId)).not.toContain('the-21st-account');
      expect(contacts.outbox).toEqual([]); // and nothing about it was recorded
    });

    // Dropping the link is the right call and a silent one is not: somebody with 20 accounts is worth knowing about. The line names the
    // contact and the product by id and says why; the address, the name and the external user id never reach a log.
    it('says it did not remember the identity, naming the contact and the product by id and nothing personal', async () => {
      const crowded = expectOk(Contact.create({ email: JANE, displayName: 'Jane Doe', identity: { productId: PRODUCT, externalUserId: 'old-0' } }, seed));
      for (let i = 1; i < 20; i += 1) expectOk(crowded.linkIdentity({ productId: PRODUCT, externalUserId: `old-${i}` }, seed));
      expectOk(await contacts.save(crowded));
      expectOk(await fromToken({ externalUserId: 'the-21st-account-canary' }));
      expect(logger.warnings).toEqual([{ event: 'contact_identity_link_skipped', fields: { code: 'INVALID_CONTACT_DATA', field: 'identity', contactId: crowded.id, productId: PRODUCT } }]);
      expect(JSON.stringify(logger.warnings)).not.toMatch(/jane|acme|canary|old-/i);
    });

    it('stays quiet when the identity was linked, and when the contact already had it', async () => {
      expectOk(await fromToken());
      expectOk(await fromToken());
      expect(logger.warnings).toEqual([]);
    });
  });

  describe('steps 2 to 4: the e-mail channel and the API', () => {
    it('creates the contact on the first sight, with the local part of the address as name when the sender gave none', async () => {
      const result = expectOk(await fromEmail('  Jane.Doe@ACME.example.com '));
      expect(result.created).toBe(true);
      expect(await snapshotOf(result.contactId)).toMatchObject({ email: JANE, displayName: 'jane.doe', identities: [] });
    });

    it('takes the sender name for a new contact and finds the same contact again, however the address is typed', async () => {
      const first = expectOk(await fromEmail('jane@acme.example.com', 'Jane Doe'));
      const again = expectOk(await fromEmail('JANE@Acme.Example.com', 'Somebody else entirely'));
      expect(again).toEqual({ contactId: first.contactId, companyId: null, created: false });
      expect((await snapshotOf(first.contactId)).displayName).toBe('Jane Doe'); // a name in a mail header is not a claim to trust
      expect(contacts.outbox.map((e) => e.type)).toEqual(['contacts.contact-created']);
    });

    it('step 3: links the company that owns the domain of the address', async () => {
      const acme = await aCompany('Acme', 'acme.example.com');
      const result = expectOk(await fromEmail('jane@acme.example.com'));
      expect(result.companyId).toBe(acme);
      expect((await snapshotOf(result.contactId)).companyId).toBe(acme);
    });

    it('step 3 excludes free providers: a company can never be found through gmail.com, even if one holds it in its data', async () => {
      expectOk(await companies.save(Company.fromSnapshot({ id: '00000000-0000-7000-8000-0000000000e1', version: 0, name: 'Corrupt', domains: ['gmail.com'] })));
      expect(expectOk(await fromEmail('someone@gmail.com')).companyId).toBeNull();
      expect(expectOk(await fromEmail('someone@GMAIL.com')).companyId).toBeNull();
    });

    it('does not link one whose data are frozen: nobody said it, only the domain does (ADR-0191 §5). What their product says counts', async () => {
      const { contactId } = expectOk(await fromEmail(JANE));
      const contact = (await contacts.findById(contactId)).unwrap();
      contact.freeze(seed);
      expectOk(await contacts.save(contact));
      const acme = await aCompany('Acme', 'acme.example.com');
      expect(expectOk(await fromEmail(JANE))).toEqual({ contactId, companyId: null, created: false });
      expect(expectOk(await fromToken({ companyName: 'Acme' }))).toEqual({ contactId, companyId: acme, created: false });
    });

    it('matches the whole domain: a subdomain, or a name that only ends like the domain, is not the company', async () => {
      await aCompany('Acme', 'acme.example.com');
      expect(expectOk(await fromEmail('a@mail.acme.example.com')).companyId).toBeNull();
      expect(expectOk(await fromEmail('b@notacme.example.com')).companyId).toBeNull();
    });

    it('step 4: a contact without a company is created, and the company is picked up once it exists', async () => {
      const first = expectOk(await fromEmail('jane@acme.example.com'));
      expect(first.companyId).toBeNull();
      const acme = await aCompany('Acme', 'acme.example.com');
      contacts.outbox.length = 0;
      const later = expectOk(await fromEmail('jane@acme.example.com'));
      expect(later).toEqual({ contactId: first.contactId, companyId: acme, created: false });
      expect(contacts.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.contact-company-changed', { contactId: first.contactId, from: null, to: acme, reason: 'EMAIL_DOMAIN' }]]);
    });

    it('never takes a contact away from the company it is linked to because of its domain', async () => {
      const chosen = await aCompany('Chosen');
      await aCompany('Acme', 'acme.example.com');
      const created = expectOk(await fromEmail('jane@elsewhere.example.org'));
      const loaded = (await contacts.findById(created.contactId)).unwrap();
      expectOk(loaded.changeCompany(chosen, 'CONTACT_LINK', seed));
      expectOk(await contacts.save(loaded));
      expect(expectOk(await fromEmail('jane@elsewhere.example.org')).companyId).toBe(chosen);
    });

    it('clears the bounced-address flag when an authenticated e-mail comes from that address, and only then (ADR-0061 §8)', async () => {
      const created = expectOk(await fromEmail(JANE));
      const loaded = (await contacts.findById(created.contactId)).unwrap();
      loaded.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: new Date('2020-01-01T00:00:00.000Z') }, seed);
      expectOk(await contacts.save(loaded));
      contacts.outbox.length = 0;
      expectOk(await fromEmail(JANE)); // not authenticated: anybody can put the address in From
      expect((await snapshotOf(created.contactId)).bouncedAddress).not.toBeNull();
      expectOk(await resolve.execute({ actor: SYSTEM, email: JANE.toUpperCase(), senderAuthenticated: true }));
      expect((await snapshotOf(created.contactId)).bouncedAddress).toBeNull();
      expect(contacts.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.contact-address-bounce-cleared', { contactId: created.contactId, reason: 'MAILBOX_FULL' }]]);
    });

    it('records that an authenticated e-mail confirmed the address even with no flag, so a bounce from before it processed later flags nothing (ADR-0061 §8)', async () => {
      const created = expectOk(await fromEmail(JANE));
      const before = await snapshotOf(created.contactId);
      contacts.outbox.length = 0;
      expectOk(await fromEmail(JANE)); // not authenticated: nothing to record, nothing written
      expect(await snapshotOf(created.contactId)).toEqual(before);
      expectOk(await resolve.execute({ actor: SYSTEM, email: JANE, senderAuthenticated: true }));
      const confirmed = await snapshotOf(created.contactId);
      expect(confirmed).toMatchObject({ bouncedAddress: null, bounceClearedAt: new Date('2026-01-01T00:00:00.000Z'), version: before.version + 1 });
      expect(contacts.outbox).toEqual([]);
      const loaded = (await contacts.findById(created.contactId)).unwrap();
      expect(loaded.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: new Date('2025-12-31T23:59:00.000Z') }, seed)).toEqual({ flagged: false });
    });
  });

  describe('rejections', () => {
    it.each([
      ['no system user and no address', {}, 'email'],
      ['an address that is not one', { email: 'jane' }, 'email'],
      ['claims with an address that is not one', { systemUser: claims({ email: 'jane' }) }, 'email'],
      ['claims with a product that is not a UUID', { systemUser: claims({ productId: 'ibu' }) }, 'identity'],
      ['claims with a blank external user id', { systemUser: claims({ externalUserId: '' }) }, 'identity'],
      ['claims with a blank name', { systemUser: claims({ displayName: '  ' }) }, 'displayName'],
    ])('rejects %s, writing nothing', async (_, partial, field) => {
      expect(expectErr(await resolve.execute({ actor: SYSTEM, ...partial }), InvalidContactDataError).field).toBe(field);
      expect(contacts.outbox).toEqual([]);
    });
  });

  // Two requests that both found nobody and both create the contact: the unique indexes let one win. The loser's
  // transaction is rolled back (MongoDB aborts it on the duplicate), so it resolves again in a fresh one and finds the winner.
  describe('under concurrency', () => {
    const winnerWins = (reason: 'IDENTITY' | 'EMAIL') => {
      const realSave = contacts.save.bind(contacts);
      let lost = false;
      vi.spyOn(contacts, 'save').mockImplementation(async (contact) => {
        if (lost || contact.toSnapshot().version !== 0) return realSave(contact);
        lost = true;
        const winner = expectOk(Contact.create({ email: JANE, displayName: 'Jane Doe', identity: { productId: PRODUCT, externalUserId: 'user-4711' } }, seed));
        expectOk(await realSave(winner)); // the other request committed first
        return Err(new ContactAlreadyExistsError(reason));
      });
    };

    it.each(['IDENTITY', 'EMAIL'] as const)('resolves to the contact that won the race after a duplicate on the %s', async (reason) => {
      winnerWins(reason);
      const result = expectOk(await fromToken());
      expect(result.created).toBe(false);
      expect(await contacts.findByIdentity({ productId: PRODUCT, externalUserId: 'user-4711' }).then((o) => o.unwrap().id)).toBe(result.contactId);
      expect([...new Set(contacts.outbox.map((e) => e.aggregateId))]).toHaveLength(1); // one contact exists
    });

    it('also resolves again after a concurrent modification of the contact it was updating', async () => {
      const first = expectOk(await fromToken());
      const realSave = contacts.save.bind(contacts);
      vi.spyOn(contacts, 'save').mockImplementationOnce(() => Promise.resolve(Err(new ConcurrencyError('Contact', first.contactId))));
      vi.spyOn(contacts, 'save').mockImplementation(realSave);
      expectOk(await fromToken({ displayName: 'Jane D.' }));
      expect((await snapshotOf(first.contactId)).displayName).toBe('Jane D.');
    });

    it('gives up after one more attempt and hands the conflict back, so the caller can retry', async () => {
      const save = vi.spyOn(contacts, 'save').mockResolvedValue(Err(new ContactAlreadyExistsError('IDENTITY')));
      expectErr(await fromToken(), ContactAlreadyExistsError);
      expect(save).toHaveBeenCalledTimes(2);
    });
  });

  it('never puts the address, the name or the external user id in an event', async () => {
    await aCompany('Secret Company', 'acme.example.com');
    expectOk(await fromToken({ companyName: 'Secret Company', displayName: 'Secret Person', externalUserId: 'secret-user-id' }));
    expectOk(await fromToken({ displayName: 'Another Secret', email: 'secret.new@acme.example.com', externalUserId: 'secret-user-id' }));
    const text = JSON.stringify(contacts.outbox);
    for (const secret of ['jane', 'Secret Person', 'Another Secret', 'secret-user-id', 'secret.new', 'Secret Company']) expect(text).not.toContain(secret);
  });
});
