import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Contact } from '../../../domain/contact.js';
import { ContactAlreadyExistsError } from '../../../domain/contact.errors.js';
import type { ContactRepository } from '../../../domain/contact.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ContactRepositoryWorld {
  readonly repository: ContactRepository;
  reset(): Promise<void>;
}

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
export const COMPANY = '00000000-0000-7000-8000-0000000000dd';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function contactRepositoryContract(make: () => Promise<ContactRepositoryWorld>): void {
  let world: ContactRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aContact = (email: string, identity?: { productId: string; externalUserId: string }, companyId: string | null = null): Contact =>
    expectOk(Contact.create({ email, displayName: 'Jane Doe', companyId, ...(identity === undefined ? {} : { identity }) }, ctx));
  const stored = async (contact: Contact): Promise<Contact> => (await world.repository.findById(contact.id)).unwrap();

  describe('ContactRepository contract', () => {
    it('persists and reloads every field, identities and company included, with the version', async () => {
      const contact = aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' }, COMPANY);
      expectOk(contact.linkIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-2' }, ctx));
      expectOk(await world.repository.save(contact));
      expect((await stored(contact)).toSnapshot()).toEqual({ ...contact.toSnapshot(), version: 1 });
    });

    it('persists the bounced-address flag and the instant it was last cleared (ADR-0061 §8)', async () => {
      const contact = aContact('jane@acme.example.com');
      contact.flagBouncedAddress({ email: 'jane@acme.example.com', code: 'MAILBOX_FULL', at: new Date('2020-01-01T00:00:00.000Z') }, ctx);
      expectOk(await world.repository.save(contact));
      const flagged = await stored(contact);
      expect(flagged.toSnapshot()).toEqual({ ...contact.toSnapshot(), version: 1 });
      flagged.clearBouncedAddress(ctx);
      expectOk(await world.repository.save(flagged));
      expect((await stored(contact)).toSnapshot()).toMatchObject({ bouncedAddress: null, bounceClearedAt: ctx.now, version: 2 });
    });

    it('persists the last activity, and a contact stored before it was kept has none (ADR-0191 §6)', async () => {
      const contact = Contact.fromSnapshot({ ...aContact('jane@acme.example.com').toSnapshot(), lastActivityAt: null });
      expectOk(await world.repository.save(contact));
      const before = await stored(contact);
      expect(before.toSnapshot().lastActivityAt).toBeNull();
      before.seen(ctx);
      expectOk(await world.repository.save(before));
      expect((await stored(contact)).toSnapshot()).toMatchObject({ lastActivityAt: ctx.now, version: 2 });
    });

    it('persists since when their data are frozen, and that they are not any more (ADR-0191 §5)', async () => {
      const contact = aContact('jane@acme.example.com');
      expectOk(await world.repository.save(contact));
      expect((await stored(contact)).frozen).toBe(false);
      const frozen = await stored(contact);
      frozen.freeze(ctx);
      expectOk(await world.repository.save(frozen));
      expect((await stored(contact)).toSnapshot().frozenAt).toEqual(ctx.now);
      const thawed = await stored(contact);
      thawed.unfreeze(ctx);
      expectOk(await world.repository.save(thawed));
      expect((await stored(contact)).frozen).toBe(false);
    });

    it('answers None for an unknown id, address or identity', async () => {
      expectOk(await world.repository.save(aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.repository.findByEmail('nobody@acme.example.com')).isNone()).toBe(true);
      expect((await world.repository.findByIdentity({ productId: PRODUCT, externalUserId: 'u-9' })).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write, keeping the stored state', async () => {
      const contact = aContact('jane@acme.example.com');
      expectOk(await world.repository.save(contact));
      const [a, b] = [await stored(contact), await stored(contact)];
      expectOk(a.changeCompany(COMPANY, 'CONTACT_LINK', ctx));
      expectOk(b.changeDetails({ displayName: 'Someone Else' }, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(contact)).toSnapshot()).toMatchObject({ companyId: COMPANY, displayName: 'Jane Doe' });
    });

    describe('a known contact by e-mail address (docs/03, step 2)', () => {
      it('finds the contact whatever the case or blanks of the address it is asked with', async () => {
        const contact = aContact('jane.doe@acme.example.com');
        expectOk(await world.repository.save(contact));
        expect((await world.repository.findByEmail('  Jane.DOE@ACME.example.com ')).unwrap().id).toBe(contact.id);
        expect((await world.repository.findByEmail('not an address')).isNone()).toBe(true);
      });

      it('refuses a second contact with the same address, writing nothing of it', async () => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com')));
        const rival = aContact('JANE@acme.example.com');
        const error = expectErr(await world.repository.save(rival), ContactAlreadyExistsError);
        expect(error.reason).toBe('EMAIL');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
      });

      it('refuses to change the address to one another contact has, keeping the stored contact as it was', async () => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com')));
        const other = aContact('john@acme.example.com');
        expectOk(await world.repository.save(other));
        const loaded = await stored(other);
        expectOk(loaded.changeDetails({ email: 'jane@acme.example.com' }, ctx));
        expect(expectErr(await world.repository.save(loaded), ContactAlreadyExistsError).reason).toBe('EMAIL');
        expect((await stored(other)).toSnapshot().email).toBe('john@acme.example.com');
      });
    });

    describe('a system user identified by the token of a product (docs/03, step 1; ADR-0023)', () => {
      it('finds the contact by product and external user id, and only when BOTH belong to the same identity', async () => {
        const jane = aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' });
        expectOk(jane.linkIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-2' }, ctx));
        expectOk(await world.repository.save(jane));
        expect((await world.repository.findByIdentity({ productId: PRODUCT, externalUserId: 'u-1' })).unwrap().id).toBe(jane.id);
        expect((await world.repository.findByIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-2' })).unwrap().id).toBe(jane.id);
        // The user id of one identity with the product of the other: no such identity, even inside the same document.
        expect((await world.repository.findByIdentity({ productId: PRODUCT, externalUserId: 'u-2' })).isNone()).toBe(true);
        expect((await world.repository.findByIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-1' })).isNone()).toBe(true);
      });

      // UUID text is case insensitive: another spelling of a product id is the same product, so the same identity (the store
      // compares the BSON value; a repository that compared text would answer "unknown" and let a contact be created twice).
      it('finds the contact whatever the letter case of the product id', async () => {
        const jane = aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' });
        expectOk(await world.repository.save(jane));
        expect(PRODUCT.toUpperCase()).not.toBe(PRODUCT); // the id has letters: the two spellings differ
        expect((await world.repository.findByIdentity({ productId: PRODUCT.toUpperCase(), externalUserId: 'u-1' })).unwrap().id).toBe(jane.id);
      });

      // No contact can hold an identity whose product is not an id (the aggregate refuses it), so what a lookup with one proves is that the
      // store does not choke on it: the Mongo driver throws on a BSON UUID built from such text, and the answer is "nobody", never a fault.
      // The user id is one a stored contact does have, so a store that compared the text of the other half alone could not pass.
      it.each([
        ['text that is not a UUID', 'not-a-uuid'],
        ['an empty string', ''],
        ['a UUID with a blank around it', ` ${PRODUCT} `],
        ['a UUID in braces', `{${PRODUCT}}`],
        ['a UUID with a prefix', `urn:uuid:${PRODUCT}`],
        ['a UUID cut short', PRODUCT.slice(0, -1)],
      ])('finds nobody, and does not fail, for a product that is %s', async (_, productId) => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
        expect((await world.repository.findByIdentity({ productId, externalUserId: 'u-1' })).isNone()).toBe(true);
      });

      it('lets the same external user id exist in two products: it is the product\'s own id, unique per product only', async () => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
        expectOk(await world.repository.save(aContact('john@acme.example.com', { productId: OTHER_PRODUCT, externalUserId: 'u-1' })));
      });

      it('refuses a second contact with the same identity, writing nothing of it', async () => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
        const rival = aContact('john@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' });
        expect(expectErr(await world.repository.save(rival), ContactAlreadyExistsError).reason).toBe('IDENTITY');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
      });

      it('refuses to link an identity another contact already has, keeping the stored contact as it was', async () => {
        expectOk(await world.repository.save(aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
        const other = aContact('john@acme.example.com');
        expectOk(await world.repository.save(other));
        const loaded = await stored(other);
        expectOk(loaded.linkIdentity({ productId: PRODUCT, externalUserId: 'u-1' }, ctx));
        expect(expectErr(await world.repository.save(loaded), ContactAlreadyExistsError).reason).toBe('IDENTITY');
        expect((await stored(other)).toSnapshot().identities).toEqual([]);
      });
    });

    // ADR-0116 §3: a customer of a group's widget is found by (groupId, sub), with a unique index of its own beside the products' one.
    describe('a system user identified by the token of a group (ADR-0116 §3)', () => {
      const GROUP = '00000000-0000-7000-8000-0000000000ee';
      const OTHER_GROUP = '00000000-0000-7000-8000-0000000000ef';
      const aGroupContact = (email: string, groupId: string, externalUserId: string): Contact =>
        expectOk(Contact.create({ email, displayName: 'Jane Doe', groupIdentity: { groupId, externalUserId } }, ctx));

      it('persists the group identity and finds the contact by it, only when group AND user id belong to the same identity', async () => {
        const jane = aGroupContact('jane@acme.example.com', GROUP, 'u-1');
        expectOk(jane.linkGroupIdentity({ groupId: OTHER_GROUP, externalUserId: 'u-2' }, ctx));
        expectOk(await world.repository.save(jane));
        expect((await stored(jane)).toSnapshot()).toEqual({ ...jane.toSnapshot(), version: 1 });
        expect((await world.repository.findByGroupIdentity({ groupId: GROUP.toUpperCase(), externalUserId: 'u-1' })).unwrap().id).toBe(jane.id);
        expect((await world.repository.findByGroupIdentity({ groupId: GROUP, externalUserId: 'u-2' })).isNone()).toBe(true);
        expect((await world.repository.findByGroupIdentity({ groupId: 'not-a-uuid', externalUserId: 'u-1' })).isNone()).toBe(true);
        // A group id is never a product id: the same pair as a product identity is nobody.
        expect((await world.repository.findByIdentity({ productId: GROUP, externalUserId: 'u-1' })).isNone()).toBe(true);
      });

      it('lets the same sub exist in two groups and in a product, and contacts with group identities only coexist', async () => {
        expectOk(await world.repository.save(aGroupContact('jane@acme.example.com', GROUP, 'u-1')));
        expectOk(await world.repository.save(aGroupContact('john@acme.example.com', OTHER_GROUP, 'u-1')));
        expectOk(await world.repository.save(aContact('ann@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })));
        expectOk(await world.repository.save(aGroupContact('bob@acme.example.com', GROUP, 'u-9')));
      });

      it('refuses a second contact with the same group identity, writing nothing of it', async () => {
        expectOk(await world.repository.save(aGroupContact('jane@acme.example.com', GROUP, 'u-1')));
        const rival = aGroupContact('john@acme.example.com', GROUP, 'u-1');
        expect(expectErr(await world.repository.save(rival), ContactAlreadyExistsError).reason).toBe('IDENTITY');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
      });

      it('keeps a group identity unique per tenant only', async () => {
        expectOk(await world.repository.save(aGroupContact('jane@acme.example.com', GROUP, 'u-1')));
        const there = inTenant(OTHER_TENANT_ID, () => aGroupContact('jane@acme.example.com', GROUP, 'u-1'));
        expectOk(await inTenant(OTHER_TENANT_ID, () => world.repository.save(there)));
        expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByGroupIdentity({ groupId: GROUP, externalUserId: 'u-1' }))).unwrap().id).toBe(there.id);
      });
    });

    it('lets many contacts without an identity coexist (the e-mail channel creates most of them)', async () => {
      for (const name of ['a', 'b', 'c']) expectOk(await world.repository.save(aContact(`${name}@acme.example.com`)));
    });
  });

  // ADR-0092 §1 and §3: the contacts of a domain that have no company, found by the normalized domain of their address (exactly that domain, not a
  // suffix) through an index, paged by id so that a consumer can walk them outside the admin's request, and counted for the suggestions.
  describe('contacts without a company by the domain of their address (ADR-0092)', () => {
    const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000de';
    const seed = async (): Promise<{ free: Contact[] }> => {
      const free = [aContact('a@acme.example.com'), aContact('B@ACME.example.com'), aContact('c@acme.example.com')];
      for (const contact of [
        ...free,
        aContact('linked@acme.example.com', undefined, COMPANY),
        aContact('sub@mail.acme.example.com'),
        aContact('other@notacme.example.com'),
      ])
        expectOk(await world.repository.save(contact));
      return { free };
    };
    const ascending = (contacts: Contact[]): string[] => contacts.map((c) => c.id).sort();

    it('pages the ids of the contacts of exactly that domain and without a company, ascending by id after a given one', async () => {
      const { free } = await seed();
      const all = ascending(free);
      expect(await world.repository.idsWithoutCompanyByDomain('acme.example.com', { limit: 10 })).toEqual(all);
      expect(await world.repository.idsWithoutCompanyByDomain('acme.example.com', { limit: 2 })).toEqual(all.slice(0, 2));
      expect(await world.repository.idsWithoutCompanyByDomain('acme.example.com', { afterId: all[1]!, limit: 2 })).toEqual(all.slice(2));
      expect(await world.repository.idsWithoutCompanyByDomain('acme.example.com', { afterId: all[2]!, limit: 2 })).toEqual([]);
    });

    it('counts the contacts of exactly that domain and without a company', async () => {
      await seed();
      expect(await world.repository.countWithoutCompanyByDomain('acme.example.com')).toBe(3);
      expect(await world.repository.countWithoutCompanyByDomain('mail.acme.example.com')).toBe(1);
      expect(await world.repository.countWithoutCompanyByDomain('example.com')).toBe(0);
    });

    it('normalizes the domain it is asked with, and finds nobody, without failing, for a value that is not a domain', async () => {
      await seed();
      expect(await world.repository.idsWithoutCompanyByDomain(' ACME.Example.com ', { limit: 10 })).toHaveLength(3);
      expect(await world.repository.countWithoutCompanyByDomain('@acme.example.com')).toBe(3);
      for (const value of ['', 'jane@acme.example.com', 'localhost', 'acme.example.com/x']) {
        expect(await world.repository.idsWithoutCompanyByDomain(value, { limit: 10 }), value).toEqual([]);
        expect(await world.repository.countWithoutCompanyByDomain(value), value).toBe(0);
      }
    });

    it('follows a change of address or of company: the domain is the current address\'s, and a linked contact leaves the set', async () => {
      const { free } = await seed();
      const [first, second] = free as [Contact, Contact];
      const moved = await stored(first);
      expectOk(moved.changeDetails({ email: 'a@elsewhere.example.org' }, ctx));
      expectOk(await world.repository.save(moved));
      const linked = await stored(second);
      expectOk(linked.changeCompany(OTHER_COMPANY, 'DOMAIN_ADDED', ctx));
      expectOk(await world.repository.save(linked));
      expect(await world.repository.countWithoutCompanyByDomain('acme.example.com')).toBe(1);
      expect(await world.repository.idsWithoutCompanyByDomain('elsewhere.example.org', { limit: 10 })).toEqual([first.id]);
    });

    it('only sees the contacts of its own tenant', async () => {
      await seed();
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.repository.idsWithoutCompanyByDomain('acme.example.com', { limit: 10 })).toEqual([]);
        expect(await world.repository.countWithoutCompanyByDomain('acme.example.com')).toBe(0);
      });
    });
  });

  describe('ContactRepository isolation between tenants (ADR-0030 §6)', () => {
    const inOther = <T>(work: () => Promise<T>): Promise<T> => inTenant(OTHER_TENANT_ID, work);

    it('never finds or updates a contact of another tenant, by id, address or identity', async () => {
      const contact = aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' });
      expectOk(await world.repository.save(contact));
      const loaded = await stored(contact);
      await inOther(async () => {
        expect((await world.repository.findById(contact.id)).isNone()).toBe(true);
        expect((await world.repository.findByEmail('jane@acme.example.com')).isNone()).toBe(true);
        expect((await world.repository.findByIdentity({ productId: PRODUCT, externalUserId: 'u-1' })).isNone()).toBe(true);
        expectOk(loaded.changeCompany(COMPANY, 'CONTACT_LINK', ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(contact)).toSnapshot()).toMatchObject({ companyId: null, version: 1 });
    });

    it('keeps an address and an identity unique per tenant only: another tenant has a contact of its own', async () => {
      const here = aContact('jane@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' });
      const there = inTenant(OTHER_TENANT_ID, () => aContact('JANE@acme.example.com', { productId: PRODUCT, externalUserId: 'u-1' })); // built by an actor of that tenant
      expectOk(await world.repository.save(here));
      expectOk(await inOther(() => world.repository.save(there)));
      expect((await world.repository.findByEmail('jane@acme.example.com')).unwrap().id).toBe(here.id);
      expect((await inOther(() => world.repository.findByIdentity({ productId: PRODUCT, externalUserId: 'u-1' }))).unwrap().id).toBe(there.id);
      const rival = inTenant(OTHER_TENANT_ID, () => aContact('jane@acme.example.com'));
      expect(expectErr(await inOther(() => world.repository.save(rival)), ContactAlreadyExistsError).reason).toBe('EMAIL');
    });
  });
}

export { describe };
