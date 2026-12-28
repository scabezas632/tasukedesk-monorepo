import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidStatusPageDataError, StatusPageAddressTakenError } from '../status-pages.errors.js';
import { StatusPages } from '../status-pages.js';

const id = (n: string) => `00000000-0000-7000-8000-0000000000${n}`;
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id('f1'), tenantAdmin: true, memberships: [], teamIds: [] };
const IBUILDER = { groupId: id('a1'), name: 'iBuilder' };
const ICONSTRUYE = { groupId: id('a2'), name: 'IConstruye' };
const GENERAL = { groupId: null, name: 'general' };
const SHARED = 'status.example.com';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor });

type Of = { groupId: string | null; name: string };
/** The pages of an organization with these on, as they read after being stored: nothing recorded. */
function pagesAt(domains: readonly string[], ...on: Of[]): StatusPages {
  const pages = StatusPages.open(TEST_TENANT_ID);
  for (const page of on) pages.turnOn(page, domains, ctx());
  return StatusPages.fromSnapshot(pages.toSnapshot());
}
const pagesWith = (...on: Of[]): StatusPages => pagesAt([], ...on);
const events = (pages: StatusPages) => pages.pullEvents().map(({ type, payload }) => [type, payload]);
/** The page at an ending, where there is no domain. */
const find = (pages: StatusPages, slug: string) => pages.find({ domain: null, slug }, []);
const slugOf = (pages: StatusPages, of: Of) => pages.placeOf(of, []).slug;
const changeSlug = (pages: StatusPages, of: Of, slug: string) => pages.changeAddress(of, { domain: null, slug }, [], ctx());
const at = (slug: string) => ({ domain: null, alone: false, slug });
/** What an address leads to: a page, and where it is now. */
const leadsTo = ({ groupId }: Of, domain: string | null, slug: string | null) => ({ groupId, address: { domain, slug } });

describe('the public status pages of an organization (ADR-0173 §8)', () => {
  it('has none on until somebody turns one on, and stores nothing for that', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    expect([pages.isOn(null), pages.isOn(IBUILDER.groupId), find(pages, 'ibuilder'), pages.hasChanges]).toEqual([false, false, undefined, false]);
  });

  it('turns on the page of one group alone, at an address made from its name', () => {
    const pages = pagesWith(IBUILDER);
    expect(find(pages, 'ibuilder')).toEqual(leadsTo(IBUILDER, null, 'ibuilder'));
    expect([pages.isOn(IBUILDER.groupId), pages.isOn(ICONSTRUYE.groupId), pages.isOn(null)]).toEqual([true, false, false]);
  });

  it('finds an address however it was typed', () => {
    expect(find(pagesWith(IBUILDER), 'iBuilder')?.address.slug).toBe('ibuilder');
  });

  it.each([
    ['iBuilder', 'ibuilder'],
    ['  Gestión de  Obras (Ñuble) ', 'gestion-de-obras-nuble'],
    ['株式会社', 'status'],
    ['v1', 'v1-2'], // the paths of the API
    [`${'a'.repeat(59)} b`, 'a'.repeat(59)],
  ])('proposes for «%s» the address «%s»', (name, slug) => {
    expect(StatusPages.open(TEST_TENANT_ID).placeOf({ groupId: id('b1'), name }, [])).toEqual(at(slug));
  });

  it('never proposes the address of another page, not even one it had before', () => {
    const pages = pagesWith({ groupId: id('b1'), name: 'Pagos 1' });
    expect(slugOf(pages, { groupId: id('b2'), name: 'Pagos-1' })).toBe('pagos-1-2');
    changeSlug(pages, { groupId: id('b1'), name: 'Pagos 1' }, 'cobros').unwrap();
    expect(slugOf(pages, { groupId: id('b2'), name: 'Pagos-1' })).toBe('pagos-1-2');
  });

  it('keeps its address when the group is renamed, and when the page is turned off and on again', () => {
    const pages = pagesWith(IBUILDER);
    pages.turnOff(IBUILDER.groupId, ctx());
    expect([find(pages, 'ibuilder'), pages.isOn(IBUILDER.groupId)]).toEqual([undefined, false]);
    pages.turnOn({ ...IBUILDER, name: 'iBuilder 3' }, [SHARED], ctx()); // and the domain that there is since then changes nothing
    expect(find(pages, 'ibuilder')).toEqual(leadsTo(IBUILDER, null, 'ibuilder'));
  });

  it('leads from the address it had to the one it has', () => {
    const pages = pagesWith(IBUILDER);
    changeSlug(pages, IBUILDER, 'estado-ibuilder').unwrap();
    const moved = leadsTo(IBUILDER, null, 'estado-ibuilder');
    expect([find(pages, 'ibuilder'), find(pages, 'estado-ibuilder')]).toEqual([moved, moved]);
    changeSlug(pages, IBUILDER, 'ibuilder').unwrap(); // and back
    expect([find(pages, 'ibuilder')?.address.slug, find(pages, 'estado-ibuilder')?.address.slug]).toEqual(['ibuilder', 'ibuilder']);
  });

  it('keeps the last ten addresses a page had', () => {
    const pages = pagesWith(IBUILDER);
    for (let n = 1; n <= 11; n += 1) changeSlug(pages, IBUILDER, `estado-${n}`).unwrap();
    expect([find(pages, 'ibuilder'), find(pages, 'estado-1')?.address.slug]).toEqual([undefined, 'estado-11']);
  });

  it('keeps each of them once, however many times a page goes back to it', () => {
    const pages = pagesWith(IBUILDER);
    for (let n = 1; n <= 12; n += 1) changeSlug(pages, IBUILDER, n % 2 === 0 ? 'obras' : 'compras').unwrap();
    expect(pages.toSnapshot().pages[0]).toMatchObject({ slug: 'obras', formerAddresses: ['/ibuilder', '/compras'] });
  });

  it('gives a page the address that another one had, which then leads there, and refuses the one that another has', () => {
    const pages = pagesWith(IBUILDER, ICONSTRUYE);
    expect(changeSlug(pages, ICONSTRUYE, 'ibuilder').unwrapErr()).toBeInstanceOf(StatusPageAddressTakenError);
    changeSlug(pages, IBUILDER, 'obras').unwrap();
    changeSlug(pages, ICONSTRUYE, 'ibuilder').unwrap();
    expect([find(pages, 'ibuilder')?.groupId, find(pages, 'obras')?.groupId]).toEqual([ICONSTRUYE.groupId, IBUILDER.groupId]);
  });

  it('gives a page also the address of one that is off, which starts again with another', () => {
    const pages = pagesWith(IBUILDER, ICONSTRUYE);
    changeSlug(pages, IBUILDER, 'obras').unwrap();
    pages.turnOff(IBUILDER.groupId, ctx());
    expect(slugOf(pages, { groupId: id('b9'), name: 'Obras' })).toBe('obras-2'); // never proposed: it is turned on again where it was
    changeSlug(pages, ICONSTRUYE, 'obras').unwrap();
    pages.turnOn(IBUILDER, [], ctx());
    expect([find(pages, 'obras')?.groupId, find(pages, 'ibuilder')]).toEqual([ICONSTRUYE.groupId, leadsTo(IBUILDER, null, 'ibuilder')]);
  });

  it.each(['', 'iBuilder', 'obras nuevas', '-obras', 'obras-', 'señal', 'a/b', 'v1', 'a'.repeat(61)])('refuses the address %j, and names the field only', (slug) => {
    const pages = pagesWith(IBUILDER);
    const refused = changeSlug(pages, IBUILDER, slug).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidStatusPageDataError);
    expect([refused, refused.message, pages.hasChanges]).toEqual([expect.objectContaining({ field: 'slug' }), 'Invalid status page data: slug', false]);
  });

  it('chooses the address of a page before it is turned on, and keeps nothing of the one that was only proposed', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    changeSlug(pages, IBUILDER, 'obras').unwrap();
    expect([find(pages, 'obras'), slugOf(pages, IBUILDER)]).toEqual([undefined, 'obras']);
    pages.turnOn(IBUILDER, [], ctx());
    expect([find(pages, 'obras')?.groupId, find(pages, 'ibuilder'), slugOf(pages, { groupId: id('b9'), name: 'iBuilder' })]).toEqual([IBUILDER.groupId, undefined, 'ibuilder']);
  });

  it('keeps for a page the address that was proposed, once somebody chooses it', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    changeSlug(pages, IBUILDER, 'ibuilder').unwrap();
    expect([pages.hasChanges, slugOf(pages, { ...IBUILDER, name: 'Obras' }), slugOf(pages, { groupId: id('b9'), name: 'iBuilder' })]).toEqual([true, 'ibuilder', 'ibuilder-2']);
    expect([pages.isOn(IBUILDER.groupId), pages.toSnapshot().pages]).toEqual([false, [{ groupId: IBUILDER.groupId, on: false, ...at('ibuilder'), formerAddresses: [] }]]);
  });

  it('writes the hours of every page in one zone, which has to be a place', () => {
    const pages = pagesWith(GENERAL);
    pages.configure({ timeZone: 'America/Santiago' }, ctx()).unwrap();
    expect(pages.toSnapshot().timeZone).toBe('America/Santiago');
    for (const timeZone of ['Mars/Olympus', '+03:00', '']) expect(pages.configure({ timeZone }, ctx()).unwrapErr().field).toBe('timeZone');
  });

  it('tells the last 90 days as a list until somebody chooses the bars, for all the pages at once', () => {
    const pages = pagesWith(GENERAL);
    expect(pages.history).toBe('LIST');
    pages.configure({ history: 'BARS' }, ctx()).unwrap();
    pages.configure({ showsUngrouped: true }, ctx()).unwrap(); // which leaves it as it is
    expect([pages.history, pages.toSnapshot().history]).toEqual(['BARS', 'BARS']);
  });

  it('forgets the pages of the groups that are gone, with their addresses', () => {
    const pages = pagesWith(IBUILDER, ICONSTRUYE, GENERAL);
    pages.keepOnly(new Set([ICONSTRUYE.groupId]));
    expect([find(pages, 'ibuilder'), find(pages, 'iconstruye')?.groupId, pages.isOn(null)]).toEqual([undefined, ICONSTRUYE.groupId, true]);
    expect([pages.hasChanges, slugOf(pages, { groupId: id('b9'), name: 'iBuilder' })]).toEqual([false, 'ibuilder']);
  });

  it('changes nothing and says nothing when it is asked for what already is', () => {
    const pages = pagesAt([SHARED], IBUILDER);
    pages.turnOn(IBUILDER, [SHARED], ctx());
    pages.turnOff(ICONSTRUYE.groupId, ctx());
    pages.changeAddress(IBUILDER, { domain: SHARED, slug: 'ibuilder' }, [SHARED], ctx()).unwrap();
    pages.configure({ showsUngrouped: false, history: 'LIST' }, ctx()).unwrap();
    expect([pages.hasChanges, events(pages)]).toEqual([false, []]);
  });

  it('records who turned what on, off, moved or configured, with ids and closed facts only', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    pages.turnOn(IBUILDER, [], ctx());
    pages.turnOn(GENERAL, [], ctx());
    changeSlug(pages, IBUILDER, 'obras').unwrap();
    pages.turnOff(null, ctx());
    pages.configure({ timeZone: 'America/Santiago', showsUngrouped: true }, ctx()).unwrap();
    pages.configure({ history: 'BARS' }, ctx()).unwrap();
    const recorded = events(pages);
    expect(recorded).toEqual([
      ['bulletins.status-page-turned-on', { componentGroupId: IBUILDER.groupId }],
      ['bulletins.status-page-turned-on', { componentGroupId: null }],
      ['bulletins.status-page-address-changed', { componentGroupId: IBUILDER.groupId }],
      ['bulletins.status-page-turned-off', { componentGroupId: null }],
      ['bulletins.status-pages-configured', { changed: ['TIME_ZONE', 'UNGROUPED'], showsUngrouped: true }],
      ['bulletins.status-pages-configured', { changed: ['HISTORY'], showsUngrouped: true }],
    ]);
    for (const [type, payload] of recorded) expect(bulletinsEventSchemas[type as keyof typeof bulletinsEventSchemas].safeParse(payload).success).toBe(true);
  });

  /** The domains are the installation's: whoever operates it lists them, and each page may have one alone or share it. */
  describe('at the domains of the installation', () => {
    const OWN = 'status.ibuilder.com';
    const DOMAINS = [SHARED, OWN];
    const alone = (domain: string, slug: string) => ({ domain, alone: true, slug });
    const shared = (domain: string, slug: string) => ({ domain, alone: false, slug });

    it.each([
      ['a group, the domain that has its name, alone', IBUILDER, [], alone(OWN, 'ibuilder')],
      ['a group, its ending in the first domain when none has its name', ICONSTRUYE, [], shared(SHARED, 'iconstruye')],
      ['a group with the name of what every domain ends in, an ending too', { groupId: id('b1'), name: 'Com' }, [], shared(SHARED, 'com')],
      ['the general one, the first domain alone', GENERAL, [], alone(SHARED, 'general')],
      ['the general one, its ending when another page has that domain alone', GENERAL, [[ICONSTRUYE, SHARED, null]], shared(SHARED, 'general')],
      ['a group, its ending in the domain of its name when another page has it alone', IBUILDER, [[GENERAL, OWN, null]], shared(OWN, 'ibuilder')],
      ['a group whose name leaves nothing for an address, an ending: every domain says «status»', { groupId: id('b1'), name: '株式会社' }, [], shared(SHARED, 'status')],
      ['nobody, a domain alone that another page had', GENERAL, [[ICONSTRUYE, SHARED, null], [ICONSTRUYE, SHARED, 'compras']], shared(SHARED, 'general')],
      ['nobody, an ending that another page had there', { groupId: id('b1'), name: 'Compras' }, [[ICONSTRUYE, SHARED, 'compras'], [ICONSTRUYE, SHARED, 'pedidos']], shared(SHARED, 'compras-2')],
    ] as Array<[string, Of, Array<[Of, string, string | null]>, unknown]>)('proposes for %s', (_, of, before, proposed) => {
      const pages = StatusPages.open(TEST_TENANT_ID);
      for (const [page, domain, slug] of before) pages.changeAddress(page, { domain, slug }, DOMAINS, ctx()).unwrap();
      expect(pages.placeOf(of, DOMAINS)).toEqual(proposed);
      pages.turnOn(of, DOMAINS, ctx());
      expect(pages.placeOf({ ...of, name: 'Otro' }, ['status.example.org', ...DOMAINS])).toEqual(proposed); // and it is its own from then on
    });

    it('answers in a domain only for the pages it has', () => {
      const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
      const there = (domain: string | null, slug: string | null) => pages.find({ domain, slug }, DOMAINS);
      expect([there(OWN, null), there(SHARED, 'iconstruye')]).toEqual([leadsTo(IBUILDER, OWN, null), leadsTo(ICONSTRUYE, SHARED, 'iconstruye')]);
      for (const nothing of [there(SHARED, null), there(OWN, 'iconstruye'), there(SHARED, 'ibuilder'), there(null, null)]) expect(nothing).toBeUndefined();
    });

    it('leads to a page also from the address without a domain, which every page has', () => {
      expect(pagesAt(DOMAINS, IBUILDER).find({ domain: null, slug: 'ibuilder' }, DOMAINS)).toEqual(leadsTo(IBUILDER, OWN, null));
    });

    it('has a page there, without its domain, while the installation does not list it, and back in it when it does', () => {
      const pages = pagesAt(DOMAINS, IBUILDER);
      expect([pages.placeOf(IBUILDER, [SHARED]), pages.find({ domain: null, slug: 'ibuilder' }, [SHARED])]).toEqual([at('ibuilder'), leadsTo(IBUILDER, null, 'ibuilder')]);
      pages.turnOff(IBUILDER.groupId, ctx());
      pages.turnOn(IBUILDER, [SHARED], ctx());
      expect(pages.placeOf(IBUILDER, DOMAINS)).toEqual(alone(OWN, 'ibuilder'));
    });

    it('leads from where a page was to where it is, in any domain', () => {
      const pages = pagesWith(IBUILDER);
      const move = (domain: string | null, slug: string | null) => pages.changeAddress(IBUILDER, { domain, slug }, DOMAINS, ctx()).unwrap();
      move(SHARED, 'obras');
      move(OWN, null);
      const there = (domain: string | null, slug: string | null) => pages.find({ domain, slug }, DOMAINS);
      const now = leadsTo(IBUILDER, OWN, null);
      expect([there(null, 'ibuilder'), there(null, 'obras'), there(SHARED, 'obras'), there(OWN, null)]).toEqual([now, now, now, now]);
      move(OWN, 'obras');
      expect(there(OWN, null)).toEqual(leadsTo(IBUILDER, OWN, 'obras'));
    });

    // It answers at its ending while its domain is not listed, so that is a link that somebody may have sent too.
    it.each([
      ['its domain is not listed any more', [SHARED], { domain: null, slug: 'obras' }],
      ['it had its domain alone', DOMAINS, { domain: OWN, slug: 'obras' }],
    ])('goes on leading from both of its addresses once it has another ending, when %s', (_, domains, address) => {
      const pages = pagesAt(DOMAINS, IBUILDER);
      pages.changeAddress(IBUILDER, address, domains, ctx()).unwrap();
      const now = { groupId: IBUILDER.groupId, address };
      expect([pages.find({ domain: null, slug: 'ibuilder' }, DOMAINS), pages.find({ domain: OWN, slug: null }, DOMAINS)]).toEqual([now, now]);
    });

    it('keeps the last ten there and the last ten without a domain, since each change leaves one of each', () => {
      const pages = pagesAt([SHARED], IBUILDER);
      for (let n = 1; n <= 11; n += 1) pages.changeAddress(IBUILDER, { domain: SHARED, slug: `estado-${n}` }, [SHARED], ctx()).unwrap();
      const now = leadsTo(IBUILDER, SHARED, 'estado-11');
      for (const domain of [SHARED, null]) expect(['ibuilder', 'estado-1', 'estado-10'].map((slug) => pages.find({ domain, slug }, [SHARED]))).toEqual([undefined, now, now]);
    });

    it('gives a domain alone to one page only, and to another once that one leaves it', () => {
      const pages = pagesAt(DOMAINS, IBUILDER, GENERAL);
      expect(pages.changeAddress(GENERAL, { domain: OWN, slug: null }, DOMAINS, ctx()).unwrapErr()).toMatchObject({ code: 'STATUS_PAGE_ADDRESS_TAKEN', field: 'domain' });
      pages.changeAddress(IBUILDER, { domain: OWN, slug: 'ibuilder' }, DOMAINS, ctx()).unwrap();
      pages.changeAddress(GENERAL, { domain: OWN, slug: null }, DOMAINS, ctx()).unwrap();
      const [taken, left] = [OWN, SHARED].map((domain) => pages.find({ domain, slug: null }, DOMAINS));
      expect([taken, left]).toEqual([leadsTo(GENERAL, OWN, null), leadsTo(GENERAL, OWN, null)]);
    });

    it('refuses the ending that another page shows, in any domain: each page has one of its own, for when it has no domain', () => {
      const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
      for (const domain of [SHARED, OWN, null]) {
        expect(pages.changeAddress(IBUILDER, { domain, slug: 'iconstruye' }, DOMAINS, ctx()).unwrapErr(), String(domain)).toMatchObject({ code: 'STATUS_PAGE_ADDRESS_TAKEN', field: 'slug' });
      }
    });

    it('refuses the ending of a page that has a domain alone while the installation does not list it, which is where that page is', () => {
      const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
      expect(pages.changeAddress(ICONSTRUYE, { domain: SHARED, slug: 'ibuilder' }, [SHARED], ctx()).unwrapErr()).toMatchObject({ code: 'STATUS_PAGE_ADDRESS_TAKEN', field: 'slug' });
    });

    // Nobody sees that ending while the page has a domain alone, so nobody can tell whose it is.
    describe('the ending that a page keeps without showing it', () => {
      const there = (pages: StatusPages, domain: string | null, slug: string | null) => pages.find({ domain, slug }, DOMAINS);

      it('is given to the page that asks for it, and the one that kept it stays where it is, with another', () => {
        const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
        pages.changeAddress(ICONSTRUYE, { domain: SHARED, slug: 'ibuilder' }, DOMAINS, ctx()).unwrap();
        expect([pages.placeOf(ICONSTRUYE, DOMAINS), pages.placeOf(IBUILDER, DOMAINS)]).toEqual([shared(SHARED, 'ibuilder'), alone(OWN, 'ibuilder-2')]);
        const [asked, kept] = [leadsTo(ICONSTRUYE, SHARED, 'ibuilder'), leadsTo(IBUILDER, OWN, null)];
        expect([there(pages, SHARED, 'ibuilder'), there(pages, null, 'ibuilder'), there(pages, OWN, null), there(pages, null, 'ibuilder-2')]).toEqual([asked, asked, kept, kept]);
      });

      it('is given also when it was the address of that page, before it took the domain alone', () => {
        const pages = pagesAt([SHARED], IBUILDER, ICONSTRUYE);
        pages.changeAddress(IBUILDER, { domain: SHARED, slug: null }, DOMAINS, ctx()).unwrap();
        expect(there(pages, SHARED, 'ibuilder')).toEqual(leadsTo(IBUILDER, SHARED, null)); // it leads there until somebody gives it to another
        pages.changeAddress(ICONSTRUYE, { domain: SHARED, slug: 'ibuilder' }, DOMAINS, ctx()).unwrap();
        expect([there(pages, SHARED, 'ibuilder'), there(pages, SHARED, null)]).toEqual([leadsTo(ICONSTRUYE, SHARED, 'ibuilder'), leadsTo(IBUILDER, SHARED, null)]);
      });

      it('is given without taking its domain from a page that is off, which is there when it is turned on again', () => {
        const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
        pages.changeAddress(IBUILDER, { domain: SHARED, slug: null }, DOMAINS, ctx()).unwrap(); // not the one it was proposed
        pages.turnOff(IBUILDER.groupId, ctx());
        pages.changeAddress(ICONSTRUYE, { domain: null, slug: 'ibuilder' }, DOMAINS, ctx()).unwrap();
        pages.turnOn(IBUILDER, DOMAINS, ctx());
        expect(pages.placeOf(IBUILDER, DOMAINS)).toEqual(alone(SHARED, 'ibuilder-2'));
      });

      it('is replaced by the first one, with a number, that no other page has or had', () => {
        const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
        for (const slug of ['ibuilder-2', 'compras', 'ibuilder']) pages.changeAddress(ICONSTRUYE, { domain: SHARED, slug }, DOMAINS, ctx()).unwrap();
        expect(pages.placeOf(IBUILDER, DOMAINS)).toEqual(alone(OWN, 'ibuilder-3'));
      });

      it('may be replaced by one that the page had before, which it then has once', () => {
        const pages = pagesAt(DOMAINS, IBUILDER, ICONSTRUYE);
        for (const slug of ['ibuilder-2', 'ibuilder', null]) pages.changeAddress(IBUILDER, { domain: OWN, slug }, DOMAINS, ctx()).unwrap();
        pages.changeAddress(ICONSTRUYE, { domain: SHARED, slug: 'ibuilder' }, DOMAINS, ctx()).unwrap();
        expect(pages.toSnapshot().pages.find(({ groupId }) => groupId === IBUILDER.groupId)).toMatchObject({ slug: 'ibuilder-2', formerAddresses: [`${OWN}/ibuilder-2`, `${OWN}/ibuilder`] });
      });
    });

    it.each([
      ['a domain that the installation does not have', { domain: 'status.example.org', slug: null }, 'domain'],
      ['neither a domain nor an ending', { domain: null, slug: null }, 'slug'],
      ['an ending that is none', { domain: SHARED, slug: 'Obras' }, 'slug'],
    ])('refuses %s', (_, address, field) => {
      const pages = pagesAt(DOMAINS, IBUILDER);
      expect([pages.changeAddress(IBUILDER, address, DOMAINS, ctx()).unwrapErr(), pages.hasChanges]).toEqual([expect.objectContaining({ code: 'INVALID_STATUS_PAGE_DATA', field }), false]);
    });
  });

  it.each([
    ['two pages of a group', [{ groupId: null, slug: 'a' }, { groupId: null, slug: 'b' }]],
    ['two pages with an ending', [{ groupId: null, slug: 'a' }, { slug: 'a', domain: SHARED }]],
    ['two pages with a domain alone', [{ groupId: null, slug: 'a', domain: SHARED, alone: true }, { slug: 'b', domain: SHARED, alone: true }]],
    ['an address that leads to two pages', [{ groupId: null, slug: 'a', formerAddresses: ['/b'] }, { slug: 'b' }]],
    ['a page alone in no domain', [{ slug: 'a', alone: true }]],
  ])('does not load %s', (_, broken) => {
    const pages = broken.map((page) => ({ groupId: IBUILDER.groupId, on: true, domain: null, alone: false, formerAddresses: [], ...page }));
    expect(() => StatusPages.fromSnapshot({ ...StatusPages.open(TEST_TENANT_ID).toSnapshot(), pages })).toThrow(/invariants/);
  });
});
