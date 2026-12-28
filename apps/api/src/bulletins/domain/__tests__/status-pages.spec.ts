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
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor });

/** The pages of an organization with these on, as they read after being stored: nothing recorded. */
function pagesWith(...on: Array<{ groupId: string | null; name: string }>): StatusPages {
  const pages = StatusPages.open(TEST_TENANT_ID);
  for (const page of on) pages.turnOn(page, ctx());
  return StatusPages.fromSnapshot(pages.toSnapshot());
}
const events = (pages: StatusPages) => pages.pullEvents().map(({ type, payload }) => [type, payload]);

describe('the public status pages of an organization (ADR-0173 §8)', () => {
  it('has none on until somebody turns one on, and stores nothing for that', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    expect([pages.isOn(null), pages.isOn(IBUILDER.groupId), pages.find('ibuilder'), pages.hasChanges]).toEqual([false, false, undefined, false]);
  });

  it('turns on the page of one group alone, at an address made from its name', () => {
    const pages = pagesWith(IBUILDER);
    expect(pages.find('ibuilder')).toEqual({ groupId: IBUILDER.groupId, slug: 'ibuilder' });
    expect([pages.isOn(IBUILDER.groupId), pages.isOn(ICONSTRUYE.groupId), pages.isOn(null)]).toEqual([true, false, false]);
  });

  it('finds an address however it was typed', () => {
    expect(pagesWith(IBUILDER).find('iBuilder')?.slug).toBe('ibuilder');
  });

  it.each([
    ['iBuilder', 'ibuilder'],
    ['  Gestión de  Obras (Ñuble) ', 'gestion-de-obras-nuble'],
    ['株式会社', 'status'],
    ['v1', 'v1-2'], // the paths of the API
    [`${'a'.repeat(59)} b`, 'a'.repeat(59)],
  ])('proposes for «%s» the address «%s»', (name, slug) => {
    expect(StatusPages.open(TEST_TENANT_ID).slugOf({ groupId: id('b1'), name })).toBe(slug);
  });

  it('never proposes the address of another page, not even one it had before', () => {
    const pages = pagesWith({ groupId: id('b1'), name: 'Pagos 1' });
    expect(pages.slugOf({ groupId: id('b2'), name: 'Pagos-1' })).toBe('pagos-1-2');
    pages.changeSlug({ groupId: id('b1'), name: 'Pagos 1' }, 'cobros', ctx()).unwrap();
    expect(pages.slugOf({ groupId: id('b2'), name: 'Pagos-1' })).toBe('pagos-1-2');
  });

  it('keeps its address when the group is renamed, and when the page is turned off and on again', () => {
    const pages = pagesWith(IBUILDER);
    pages.turnOff(IBUILDER.groupId, ctx());
    expect([pages.find('ibuilder'), pages.isOn(IBUILDER.groupId)]).toEqual([undefined, false]);
    pages.turnOn({ ...IBUILDER, name: 'iBuilder 3' }, ctx());
    expect(pages.find('ibuilder')).toEqual({ groupId: IBUILDER.groupId, slug: 'ibuilder' });
  });

  it('leads from the address it had to the one it has', () => {
    const pages = pagesWith(IBUILDER);
    pages.changeSlug(IBUILDER, 'estado-ibuilder', ctx()).unwrap();
    expect([pages.find('ibuilder'), pages.find('estado-ibuilder')]).toEqual([
      { groupId: IBUILDER.groupId, slug: 'estado-ibuilder' },
      { groupId: IBUILDER.groupId, slug: 'estado-ibuilder' },
    ]);
    pages.changeSlug(IBUILDER, 'ibuilder', ctx()).unwrap(); // and back
    expect([pages.find('ibuilder')?.slug, pages.find('estado-ibuilder')?.slug]).toEqual(['ibuilder', 'ibuilder']);
  });

  it('keeps the last ten addresses a page had', () => {
    const pages = pagesWith(IBUILDER);
    for (let n = 1; n <= 11; n += 1) pages.changeSlug(IBUILDER, `estado-${n}`, ctx()).unwrap();
    expect([pages.find('ibuilder'), pages.find('estado-1')?.slug]).toEqual([undefined, 'estado-11']);
  });

  it('gives a page the address that another one had, which then leads there, and refuses the one that another has', () => {
    const pages = pagesWith(IBUILDER, ICONSTRUYE);
    expect(pages.changeSlug(ICONSTRUYE, 'ibuilder', ctx()).unwrapErr()).toBeInstanceOf(StatusPageAddressTakenError);
    pages.changeSlug(IBUILDER, 'obras', ctx()).unwrap();
    pages.changeSlug(ICONSTRUYE, 'ibuilder', ctx()).unwrap();
    expect(pages.find('ibuilder')).toEqual({ groupId: ICONSTRUYE.groupId, slug: 'ibuilder' });
  });

  it('refuses also the address of a page that is off: it is turned on again where it was', () => {
    const pages = pagesWith(IBUILDER, ICONSTRUYE);
    pages.turnOff(IBUILDER.groupId, ctx());
    expect(pages.changeSlug(ICONSTRUYE, 'ibuilder', ctx()).unwrapErr()).toBeInstanceOf(StatusPageAddressTakenError);
  });

  it.each(['', 'iBuilder', 'obras nuevas', '-obras', 'obras-', 'señal', 'a/b', 'v1', 'a'.repeat(61)])('refuses the address %j, and names the field only', (slug) => {
    const pages = pagesWith(IBUILDER);
    const refused = pages.changeSlug(IBUILDER, slug, ctx()).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidStatusPageDataError);
    expect([refused, refused.message, pages.hasChanges]).toEqual([expect.objectContaining({ field: 'slug' }), 'Invalid status page data: slug', false]);
  });

  it('chooses the address of a page before it is turned on, and keeps nothing of the one that was only proposed', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    pages.changeSlug(IBUILDER, 'obras', ctx()).unwrap();
    expect([pages.find('obras'), pages.slugOf(IBUILDER)]).toEqual([undefined, 'obras']);
    pages.turnOn(IBUILDER, ctx());
    expect([pages.find('obras')?.groupId, pages.find('ibuilder'), pages.slugOf({ groupId: id('b9'), name: 'iBuilder' })]).toEqual([IBUILDER.groupId, undefined, 'ibuilder']);
  });

  it('keeps for a page the address that was proposed, once somebody chooses it', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    pages.changeSlug(IBUILDER, 'ibuilder', ctx()).unwrap();
    expect([pages.hasChanges, pages.slugOf({ ...IBUILDER, name: 'Obras' }), pages.slugOf({ groupId: id('b9'), name: 'iBuilder' })]).toEqual([true, 'ibuilder', 'ibuilder-2']);
    expect([pages.isOn(IBUILDER.groupId), pages.toSnapshot().pages]).toEqual([false, [{ groupId: IBUILDER.groupId, on: false, slug: 'ibuilder', formerSlugs: [] }]]);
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
    expect([pages.find('ibuilder'), pages.find('iconstruye')?.groupId, pages.isOn(null)]).toEqual([undefined, ICONSTRUYE.groupId, true]);
    expect([pages.hasChanges, pages.slugOf({ groupId: id('b9'), name: 'iBuilder' })]).toEqual([false, 'ibuilder']);
  });

  it('changes nothing and says nothing when it is asked for what already is', () => {
    const pages = pagesWith(IBUILDER);
    pages.turnOn(IBUILDER, ctx());
    pages.turnOff(ICONSTRUYE.groupId, ctx());
    pages.changeSlug(IBUILDER, 'ibuilder', ctx()).unwrap();
    pages.configure({ showsUngrouped: false, history: 'LIST' }, ctx()).unwrap();
    expect([pages.hasChanges, events(pages)]).toEqual([false, []]);
  });

  it('records who turned what on, off, moved or configured, with ids and closed facts only', () => {
    const pages = StatusPages.open(TEST_TENANT_ID);
    pages.turnOn(IBUILDER, ctx());
    pages.turnOn(GENERAL, ctx());
    pages.changeSlug(IBUILDER, 'obras', ctx()).unwrap();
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

  it.each([
    ['two pages of a group', { pages: [{ groupId: null, on: true, slug: 'a', formerSlugs: [] }, { groupId: null, on: true, slug: 'b', formerSlugs: [] }] }],
    ['two pages at an address', { pages: [{ groupId: null, on: true, slug: 'a', formerSlugs: [] }, { groupId: IBUILDER.groupId, on: false, slug: 'a', formerSlugs: [] }] }],
    ['an address that leads to two pages', { pages: [{ groupId: null, on: true, slug: 'a', formerSlugs: ['b'] }, { groupId: IBUILDER.groupId, on: false, slug: 'b', formerSlugs: [] }] }],
  ])('does not load %s', (_, broken) => {
    expect(() => StatusPages.fromSnapshot({ ...StatusPages.open(TEST_TENANT_ID).toSnapshot(), ...broken })).toThrow(/invariants/);
  });
});
