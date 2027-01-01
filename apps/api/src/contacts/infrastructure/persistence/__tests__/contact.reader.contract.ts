import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { searchTokens } from '../../../application/contact-search.js';
import type { ContactKnownProducts } from '../../../application/ports/contact-known-products.js';
import type { ContactListCriteria, ContactReader } from '../../../application/ports/contact.reader.js';
import { Contact } from '../../../domain/contact.js';
import type { ContactRepository } from '../../../domain/contact.repository.js';

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
export const PRODUCT_C = '00000000-0000-7000-8000-0000000000cc';
export const ACME = '00000000-0000-7000-8000-0000000c0001';
export const BETA = '00000000-0000-7000-8000-0000000c0002';

export interface ContactReaderWorld {
  readonly reader: ContactReader;
  readonly repository: ContactRepository;
  readonly known: ContactKnownProducts;
  reset(): Promise<void>;
}

interface Seed {
  readonly email: string;
  readonly name: string;
  readonly company?: string;
  /** Products that know the contact by a ticket. */
  readonly tickets?: readonly string[];
  /** A product that knows the contact by an identity. */
  readonly identity?: string;
}

/** The suite both the in-memory and the Mongo contact reader must pass (ADR-0057: the directory of the panel). */
export function contactReaderContract(make: () => Promise<ContactReaderWorld>): void {
  let world: ContactReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores a contact, known where the seed says; the ids grow, so each one is newer than the one before. Answers its id. */
  const seed = async (s: Seed): Promise<string> => {
    const contact = expectOk(
      Contact.create({ email: s.email, displayName: s.name, companyId: s.company ?? null, ...(s.identity === undefined ? {} : { identity: { productId: s.identity, externalUserId: `u-${s.email}` } }) }, ctx),
    );
    expectOk(await world.repository.save(contact));
    for (const productId of s.tickets ?? []) await world.known.markKnownIn(contact.id, productId);
    return contact.id;
  };
  const scopeA = { productIds: [PRODUCT_A], emailProductIds: [] } as const;
  const idsOf = async (criteria: Partial<ContactListCriteria>): Promise<string[]> => (await world.reader.page({ ...scopeA, limit: 50, ...criteria })).map((row) => row.id);
  const names = (text: string) => ({ nameTerms: searchTokens(text), companyIds: [] });

  describe('ContactReader contract', () => {
    it('lists the contacts known in the products of the scope, by ticket or by identity, newest first, a page at a time', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] });
      await seed({ email: 'bob@beta.example.com', name: 'Bob', tickets: [PRODUCT_B] });
      const carla = await seed({ email: 'carla@acme.example.com', name: 'Carla', identity: PRODUCT_A });
      const dora = await seed({ email: 'dora@acme.example.com', name: 'Dora', tickets: [PRODUCT_B, PRODUCT_A] });
      await seed({ email: 'eve@acme.example.com', name: 'Eve' }); // known nowhere
      expect(await idsOf({})).toEqual([dora, carla, ana]);
      expect(await idsOf({ limit: 2 })).toEqual([dora, carla]);
      expect(await idsOf({ limit: 2, after: carla })).toEqual([ana]);
      expect(await idsOf({ productIds: [] })).toEqual([]);
    });

    it('says what a row is: the name, the address, the company and the products that know the contact', async () => {
      const id = await seed({ email: 'Ana@Acme.example.com', name: 'Ana Pérez', company: ACME, identity: PRODUCT_A, tickets: [PRODUCT_B, PRODUCT_A] });
      const [row] = await world.reader.page({ ...scopeA, limit: 5 });
      expect({ ...row, knownInProductIds: [...(row?.knownInProductIds ?? [])].sort() }).toEqual({ id, displayName: 'Ana Pérez', email: 'ana@acme.example.com', companyId: ACME, knownInProductIds: [PRODUCT_A, PRODUCT_B] });
      expect((await world.reader.findById(id)).unwrap().knownInProductIds).toHaveLength(2);
    });

    it('says since when the data of a contact are frozen, and leaves them out of a page and of their company when it is asked to (ADR-0191 §5)', async () => {
      const [ana, bob] = [await seed({ email: 'ana@acme.example.com', name: 'Ana', company: ACME, tickets: [PRODUCT_A] }), await seed({ email: 'bob@acme.example.com', name: 'Bob', company: ACME, tickets: [PRODUCT_A] })];
      const contact = (await world.repository.findById(ana)).unwrap();
      contact.freeze(ctx);
      expectOk(await world.repository.save(contact));

      expect((await world.reader.page({ ...scopeA, limit: 5 })).map((row) => [row.id, row.frozenAt])).toEqual([[bob, undefined], [ana, ctx.now]]);
      expect((await world.reader.findById(ana)).unwrap().frozenAt).toEqual(ctx.now);
      expect((await world.reader.findById(bob)).unwrap()).not.toHaveProperty('frozenAt');
      expect(await idsOf({ withoutFrozen: true })).toEqual([bob]);
      expect(await idsOf({ withoutFrozen: true, match: names('Ana') })).toEqual([]);
      expect(await world.reader.namesInCompany(ACME)).toEqual(new Map([[bob, 'Bob']]));
    });

    it('searches the beginning of the words of the name, without regard to accents or letter case; every word typed must match', async () => {
      const jose = await seed({ email: 'jp@acme.example.com', name: 'José Pérez Ñuñez', tickets: [PRODUCT_A] });
      const josefa = await seed({ email: 'josefa@acme.example.com', name: 'Josefa Ruiz', tickets: [PRODUCT_A] });
      await seed({ email: 'jose.b@acme.example.com', name: 'José Pérez', tickets: [PRODUCT_B] }); // out of scope
      expect(await idsOf({ match: names('jose') })).toEqual([josefa, jose]);
      expect(await idsOf({ match: names('JOSÉ pé') })).toEqual([jose]);
      expect(await idsOf({ match: names('nun') })).toEqual([jose]);
      expect(await idsOf({ match: names('ez') })).toEqual([]); // the beginning of a word, not any part of it
      expect(await idsOf({ match: names('jose ruiz') })).toEqual([josefa]);
      expect(await idsOf({ match: { nameTerms: [], companyIds: [] } })).toEqual([]);
    });

    it('treats every term as text, never as a regular expression', async () => {
      await seed({ email: 'x@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] });
      expect(await idsOf({ match: { nameTerms: ['.*'], companyIds: [] } })).toEqual([]);
      expect(await idsOf({ match: { nameTerms: [], companyIds: [], emailPrefix: '.*' }, emailProductIds: [PRODUCT_A] })).toEqual([]);
    });

    it('matches the contacts of the companies named, as an alternative to the name', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana', company: ACME, tickets: [PRODUCT_A] });
      const beto = await seed({ email: 'beto@beta.example.com', name: 'Beto', company: BETA, tickets: [PRODUCT_A] });
      const acmeOutside = await seed({ email: 'zoe@acme.example.com', name: 'Zoe', company: ACME, tickets: [PRODUCT_C] });
      expect(await idsOf({ match: { nameTerms: searchTokens('beto'), companyIds: [ACME] } })).toEqual([beto, ana]);
      expect(await idsOf({ match: { nameTerms: [], companyIds: [ACME] } })).toEqual([ana]);
      expect(await idsOf({ match: { nameTerms: [], companyIds: [ACME] }, productIds: [PRODUCT_C] })).toEqual([acmeOutside]);
    });

    it('filters by company, alone or with a search', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana', company: ACME, tickets: [PRODUCT_A] });
      await seed({ email: 'ana@beta.example.com', name: 'Ana', company: BETA, tickets: [PRODUCT_A] });
      const alberto = await seed({ email: 'alberto@acme.example.com', name: 'Alberto', company: ACME, tickets: [PRODUCT_A] });
      expect(await idsOf({ companyId: ACME })).toEqual([alberto, ana]);
      expect(await idsOf({ companyId: ACME, match: names('ana') })).toEqual([ana]);
      expect(await idsOf({ companyId: 'acme' })).toEqual([]); // not an id: nothing, and no throw
    });

    it('compares the beginning of the address only within the products where it may be compared', async () => {
      const both = await seed({ email: 'ana.perez@acme.example.com', name: 'Ana', tickets: [PRODUCT_A, PRODUCT_B] });
      const onlyA = await seed({ email: 'ana.p@beta.example.com', name: 'Zoe', tickets: [PRODUCT_A] });
      const onlyB = await seed({ email: 'ana.q@beta.example.com', name: 'Yan', tickets: [PRODUCT_B] });
      const emailOnly = { nameTerms: [], companyIds: [], emailPrefix: 'ana.' };
      const wide = { productIds: [PRODUCT_A, PRODUCT_B] };
      expect(await idsOf({ ...wide, emailProductIds: [PRODUCT_B], match: emailOnly })).toEqual([onlyB, both]);
      expect(await idsOf({ ...wide, emailProductIds: [PRODUCT_A, PRODUCT_B], match: emailOnly })).toEqual([onlyB, onlyA, both]);
      expect(await idsOf({ ...wide, emailProductIds: [], match: emailOnly })).toEqual([]); // nowhere to compare an address
      expect(await idsOf({ ...wide, emailProductIds: [PRODUCT_A], match: { ...emailOnly, emailPrefix: 'ana.perez@acme' } })).toEqual([both]);
    });

    it('reads one contact by its id, whatever the scope, in any letter case; None for one that does not exist or text that is not an id', async () => {
      const id = await seed({ email: 'ana@acme.example.com', name: 'Ana' });
      expect((await world.reader.findById(id.toUpperCase())).unwrap()).toEqual({ id, displayName: 'Ana', email: 'ana@acme.example.com', companyId: null, knownInProductIds: [] });
      expect((await world.reader.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.reader.findById('ana@acme.example.com')).isNone()).toBe(true);
    });

    it('reads the contacts of a list of addresses in one call, however each is typed; unknown addresses and text that is not an address answer nothing', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] });
      const bob = await seed({ email: 'bob@beta.example.com', name: 'Bob', tickets: [PRODUCT_B] });
      await seed({ email: 'carla@acme.example.com', name: 'Carla' });
      const rows = await world.reader.findByEmails([' Ana@ACME.example.com', 'bob@beta.example.com', 'nobody@acme.example.com', 'not an address']);
      expect([...rows].sort((a, b) => a.displayName.localeCompare(b.displayName))).toEqual([
        { id: ana, displayName: 'Ana', email: 'ana@acme.example.com', companyId: null, knownInProductIds: [PRODUCT_A] },
        { id: bob, displayName: 'Bob', email: 'bob@beta.example.com', companyId: null, knownInProductIds: [PRODUCT_B] },
      ]);
      expect(await world.reader.findByEmails([])).toEqual([]);
    });

    it('reads the contacts of a list of ids in one call, whatever the scope and the letter case; an unknown id, one of another tenant and text that is not an id answer nothing', async () => {
      const [ana, bob] = [await seed({ email: 'ana@acme.example.com', name: 'Ana', company: ACME }), await seed({ email: 'bob@beta.example.com', name: 'Bob', tickets: [PRODUCT_B] })];
      await seed({ email: 'carla@acme.example.com', name: 'Carla' });
      const there = await inTenant(OTHER_TENANT_ID, () => seed({ email: 'dora@acme.example.com', name: 'Dora' }));
      const rows = await world.reader.findByIds([bob, ana.toUpperCase(), ana, there, '00000000-0000-7000-8000-0000000000ff', 'ana@acme.example.com']);
      expect([...rows].sort((a, b) => a.displayName.localeCompare(b.displayName))).toEqual([
        { id: ana, displayName: 'Ana', email: 'ana@acme.example.com', companyId: ACME, knownInProductIds: [] },
        { id: bob, displayName: 'Bob', email: 'bob@beta.example.com', companyId: null, knownInProductIds: [PRODUCT_B] },
      ]);
      expect(await world.reader.findByIds([])).toEqual([]);
    });

    it('finds by every word of a name, or its beginning, in any product and without accents, the newest first and at most as many as asked', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana Rojas', tickets: [PRODUCT_A] });
      const maria = await seed({ email: 'maria@beta.example.com', name: 'Ana María Rójas', tickets: [PRODUCT_B] });
      await seed({ email: 'bob@acme.example.com', name: 'Bob Rojas' });
      await inTenant(OTHER_TENANT_ID, () => seed({ email: 'ana@there.example.com', name: 'Ana Rojas' }));
      const found = async (name: string, limit = 10) => (await world.reader.findByName(name, limit)).map((row) => row.id);
      expect(await found(' rojas, ANA ')).toEqual([maria, ana]);
      expect(await found('ana roj', 1)).toEqual([maria]);
      for (const nobody of ['ana soto', '', ' -.* ']) expect(await found(nobody)).toEqual([]);
    });

    it('lists the ones whose data are frozen, the latest first, a page at a time and in any product (ADR-0191 §5)', async () => {
      const at = (day: number): Date => new Date(Date.UTC(2027, 0, day));
      const frozen = async (email: string, day: number): Promise<string> => {
        const id = await seed({ email, name: 'Ana' });
        const contact = (await world.repository.findById(id)).unwrap();
        contact.freeze({ ...ctx, now: at(day) });
        expectOk(await world.repository.save(contact));
        return id;
      };
      await seed({ email: 'free@acme.example.com', name: 'Free' });
      const [first, tied, last] = [await frozen('a@acme.example.com', 2), await frozen('b@acme.example.com', 2), await frozen('c@acme.example.com', 5)];
      await inTenant(OTHER_TENANT_ID, async () => {
        const contact = expectOk(Contact.create({ email: 'there@acme.example.com', displayName: 'There', companyId: null }, contextOfCurrentTenant(ctx)));
        contact.freeze(contextOfCurrentTenant(ctx));
        expectOk(await world.repository.save(contact));
      });
      const all = await world.reader.findFrozen({ limit: 10 });
      expect(all.map(({ id, frozenAt }) => [id, frozenAt])).toEqual([[last, at(5)], [tied, at(2)], [first, at(2)]]);
      const page = await world.reader.findFrozen({ limit: 2 });
      expect(page.map(({ id }) => id)).toEqual([last, tied]);
      expect((await world.reader.findFrozen({ limit: 2, after: { id: tied, frozenAt: at(2) } })).map(({ id }) => id)).toEqual([first]);
      expect(await world.reader.findFrozen({ limit: 2, after: { id: 'not-an-id', frozenAt: at(2) } })).toEqual([]);
    });

    it('names everybody in a company, whatever products know them; a company nobody is in, one of another tenant and text that is not an id name nobody', async () => {
      const ana = await seed({ email: 'ana@acme.example.com', name: 'Ana', company: ACME, tickets: [PRODUCT_A] });
      const bob = await seed({ email: 'bob@acme.example.com', name: 'Bob', company: ACME });
      await seed({ email: 'carla@beta.example.com', name: 'Carla', company: BETA, tickets: [PRODUCT_A] });
      await seed({ email: 'dan@example.com', name: 'Dan', tickets: [PRODUCT_A] });
      expect(await world.reader.namesInCompany(ACME.toUpperCase())).toEqual(new Map([[ana, 'Ana'], [bob, 'Bob']]));
      for (const nobody of ['00000000-0000-7000-8000-0000000c0003', 'acme', '']) expect(await world.reader.namesInCompany(nobody)).toEqual(new Map());
      expect(await inTenant(OTHER_TENANT_ID, () => world.reader.namesInCompany(ACME))).toEqual(new Map());
    });

    it('reads the addresses of the tenant of the context only (ADR-0030 §6)', async () => {
      await inTenant(OTHER_TENANT_ID, () => seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] }));
      expect(await world.reader.findByEmails(['ana@acme.example.com'])).toEqual([]);
    });

    it('answers nothing for a cursor that is not an id', async () => {
      await seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] });
      expect(await idsOf({ after: 'not-an-id' })).toEqual([]);
    });

    it('lists and finds only the contacts of the tenant of the context (ADR-0030 §6)', async () => {
      const here = await seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] });
      const there = await inTenant(OTHER_TENANT_ID, () => seed({ email: 'ana@acme.example.com', name: 'Ana', tickets: [PRODUCT_A] }));
      expect(await idsOf({ match: names('ana') })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({}))).toEqual([there]);
      expect((await world.reader.findById(there)).isNone()).toBe(true);
    });
  });
}
