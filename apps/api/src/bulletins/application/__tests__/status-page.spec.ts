import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryStatusPagesRepository } from '../../../../test/in-memory/in-memory-status-pages.repository.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import type { Audience } from '../../domain/audience.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { BulletinStage, ComponentImpact } from '../../domain/bulletin.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import { StatusPages } from '../../domain/status-pages.js';
import { GetStatusPage } from '../get-status-page.js';
import { statusPagesOf } from '../status-page-content.js';
import type { StatusPageContent } from '../status-page-content.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] };
const NORTH: Audience = { kind: 'SOME', companyIds: ['019a0000-0000-7000-8000-0000000000e1'] };
const [OWN, SHARED] = ['status.ibuilder.com', 'status.example.com'];
/** The installation has these two domains, but in what `turnOn` proposes, which is without any. */
const LINKS = { domains: [SHARED, OWN], baseOf: (_: string, domain: string | null) => Promise.resolve(domain === null ? 'https://desk.test/v1/public/status/' : `https://${domain}/`) };
const at = (slug: string | null, domain: string | null = null) => ({ domain, slug });
const LOOK = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, logo: { light: 'https://desk.test/logo', dark: null } };

describe('what a public status page shows (ADR-0173 §8)', () => {
  let store: InMemoryBulletinStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let stored: InMemoryStatusPagesRepository;
  let catalog: ServiceCatalog;
  let pages: StatusPages;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  const ctx = () => contexts.create({ actor: agent });
  const inHours = (hours: number): Date => new Date(clock.now().getTime() + hours * HOUR * 1000);

  beforeEach(() => {
    [store, catalogs, stored, clock] = [new InMemoryBulletinStore(), new InMemoryServiceCatalogRepository(), new InMemoryStatusPagesRepository(), new FakeClock()];
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    [catalog, pages] = [ServiceCatalog.open(TEST_TENANT_ID), StatusPages.open(TEST_TENANT_ID)];
  });

  const groupOf = (name: string): string => catalog.toSnapshot().groups.find((g) => g.name === name)?.id ?? catalog.createGroup({ name, visibility: { kind: 'ALL' } }, [], ctx()).unwrap();
  const component = (group: string | null, name: string): string =>
    catalog.createComponent({ name, ...(group === null ? { groupId: null, visibility: { kind: 'ALL' } } : { groupId: groupOf(group) }) }, [], ctx()).unwrap();
  const turnOn = (...groups: Array<string | null>) => groups.forEach((name) => pages.turnOn(name === null ? { groupId: null, name: 'general' } : { groupId: groupOf(name), name }, [], ctx()));
  const move = (name: string, slug: string | null, domain: string | null = null) => pages.changeAddress({ groupId: groupOf(name), name }, { domain, slug }, LINKS.domains, ctx()).unwrap();
  const incident = async (title: string, components: Array<[string, ComponentImpact]>, { audience = { kind: 'ALL' }, startedAt = null }: { audience?: Audience; startedAt?: Date | null } = {}) => {
    const input = { kind: 'INCIDENT' as const, title, components: components.map(([componentId, impact]) => ({ componentId, impact })), audience, startedAt, stage: 'INVESTIGATING' as const, text: `${title}: revisando` };
    const bulletin = Bulletin.draft(input, { component: () => true, company: () => true }, ctx()).unwrap();
    bulletin.publish(() => true, ctx()).unwrap();
    await store.save(bulletin);
    return bulletin.id;
  };
  const maintenance = async (title: string, componentId: string, starts: number, { from, audience = { kind: 'ALL' } }: { from?: number; audience?: Audience } = {}) => {
    const schedule = { startsAt: inHours(starts), endsAt: inHours(starts + 1), visibleFrom: from === undefined ? null : inHours(from) };
    const bulletin = Bulletin.draft({ kind: 'MAINTENANCE', title, components: [{ componentId }], audience, schedule, text: `${title}: ampliamos` }, { component: () => true, company: () => true }, ctx()).unwrap();
    bulletin.publish(() => true, ctx()).unwrap();
    await store.save(bulletin);
    return bulletin.id;
  };
  const post = async (bulletinId: string, stage: BulletinStage, text = 'Seguimos') => {
    const bulletin = (await store.findById(bulletinId)).unwrap();
    bulletin.post({ stage, text }, ctx()).unwrap();
    (await store.save(bulletin)).unwrap();
  };
  const open = async (slug: string | null, acceptLanguage?: string, domain: string | null = null) => {
    if (catalog.hasChanges) await catalogs.save(catalog);
    if (pages.hasChanges) await stored.save(pages);
    [catalog, pages] = [(await catalogs.findByTenant(TEST_TENANT_ID)).unwrapOr(ServiceCatalog.open(TEST_TENANT_ID)), (await stored.findByTenant(TEST_TENANT_ID)).unwrapOr(StatusPages.open(TEST_TENANT_ID))];
    return await new GetStatusPage({ pages: stored, catalogs, reader: store, appearances: { appearanceOf: () => Promise.resolve(LOOK) }, links: LINKS, clock }).execute({ tenantId: TEST_TENANT_ID, address: at(slug, domain), acceptLanguage });
  };
  const shown = async (slug: string): Promise<StatusPageContent> => {
    const view = await open(slug);
    if (view.kind !== 'PAGE') throw new Error(`no page at ${slug}`);
    return view.content;
  };
  const titles = (content: StatusPageContent) => [content.open, content.scheduled, content.past].map((some) => some.map(({ title }) => title));

  it('shows the system of its group alone, and says nothing that names another one', async () => {
    const [build, buy] = [component('iBuilder', 'Ingreso'), component('IConstruye', 'Compras')];
    component(null, 'Sitio web');
    turnOn('iBuilder', 'IConstruye', null);
    pages.configure({ showsUngrouped: true }, ctx()).unwrap();
    await incident('No se puede ingresar', [[build, 'DOWN']]);
    await incident('Fallan las compras', [[buy, 'DEGRADED']]);
    await post(await incident('Compras lentas', [[buy, 'DEGRADED']]), 'RESOLVED');
    await maintenance('Ampliamos compras', buy, 24);
    const content = await shown('ibuilder');
    expect([content.name, content.systems, titles(content)]).toEqual(['iBuilder', [{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'DOWN' }] }], [['No se puede ingresar'], [], []]]);
    for (const other of ['IConstruye', 'ompras', 'Sitio web']) expect(JSON.stringify(content), other).not.toContain(other);
  });

  it('never shows what is for some companies only, nor lets anybody guess it from how a component is', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder', null);
    await incident('Falla del Norte', [[login, 'DOWN']], { audience: NORTH });
    await post(await incident('Lentitud del Norte', [[login, 'DEGRADED']], { audience: NORTH }), 'RESOLVED');
    await maintenance('Mantención del Norte', login, 24, { audience: NORTH });
    await post(await maintenance('Cambio del Norte', login, 1, { audience: NORTH }), 'IN_PROGRESS');
    for (const slug of ['ibuilder', 'general']) {
      const content = await shown(slug);
      expect([titles(content), content.systems[0]?.components]).toEqual([[[], [], []], [{ name: 'Ingreso', state: 'OPERATIONAL' }]]);
      expect(JSON.stringify(content)).not.toContain('Norte');
    }
  });

  it('names on the page of each system only its own components of what affects several', async () => {
    const [build, buy] = [component('iBuilder', 'Ingreso'), component('IConstruye', 'Compras')];
    turnOn('iBuilder', 'IConstruye');
    await incident('Falla el correo', [[build, 'DOWN'], [buy, 'DEGRADED']]);
    expect((await shown('ibuilder')).open[0]?.components).toEqual([{ name: 'Ingreso', systemName: null, impact: 'DOWN' }]);
    expect((await shown('iconstruye')).open[0]?.components).toEqual([{ name: 'Compras', systemName: null, impact: 'DEGRADED' }]);
  });

  it('answers the same to a page that is off, to one that never was and to what is no address', async () => {
    component('iBuilder', 'Ingreso');
    component('IConstruye', 'Compras');
    turnOn('iBuilder', 'IConstruye');
    pages.turnOff(groupOf('IConstruye'), ctx());
    for (const slug of ['iconstruye', 'general', 'otra', '', '../ibuilder']) expect(await open(slug), slug).toEqual({ kind: 'UNAVAILABLE', locale: 'es' });
  });

  it('reads no bulletin for an address where there is no page', async () => {
    const never = () => Promise.reject(new Error('read'));
    const page = new GetStatusPage({ pages: stored, catalogs, reader: { openInFull: never, closedSince: never }, appearances: { appearanceOf: never }, links: { domains: [], baseOf: never }, clock });
    expect(await page.execute({ tenantId: TEST_TENANT_ID, address: at('ibuilder'), acceptLanguage: 'en' })).toEqual({ kind: 'UNAVAILABLE', locale: 'en' });
    expect(await page.execute({ tenantId: undefined, address: at('ibuilder'), acceptLanguage: undefined })).toEqual({ kind: 'UNAVAILABLE', locale: 'es' });
  });

  it('shows in the general page only the systems whose page is on, each with its components, and says whose each one is', async () => {
    const [build, buy, web] = [component('iBuilder', 'Ingreso'), component('IConstruye', 'Ingreso'), component(null, 'Sitio web')];
    const secret = component('Interno', 'Planillas');
    turnOn(null, 'iBuilder', 'IConstruye');
    await incident('Falla el ingreso', [[build, 'DOWN'], [buy, 'DEGRADED'], [web, 'DOWN'], [secret, 'DOWN']]);
    await incident('Fallan las planillas', [[secret, 'DOWN']]);
    const content = await shown('general');
    expect([content.name, content.systems, titles(content)[0]]).toEqual([
      null,
      [{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'DOWN' }] }, { name: 'IConstruye', components: [{ name: 'Ingreso', state: 'DEGRADED' }] }],
      ['Falla el ingreso'],
    ]);
    expect(content.open[0]?.components).toEqual([{ name: 'Ingreso', systemName: 'iBuilder', impact: 'DOWN' }, { name: 'Ingreso', systemName: 'IConstruye', impact: 'DEGRADED' }]);
    for (const other of ['Interno', 'lanillas', 'Sitio web']) expect(JSON.stringify(content), other).not.toContain(other);
  });

  it('shows there the components without a group once it is told to, after the systems and without a name', async () => {
    const [, web] = [component('iBuilder', 'Ingreso'), component(null, 'Sitio web')];
    turnOn(null, 'iBuilder');
    pages.configure({ showsUngrouped: true }, ctx()).unwrap();
    await incident('Falla el sitio', [[web, 'DEGRADED']]);
    const content = await shown('general');
    expect(content.systems).toEqual([{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'OPERATIONAL' }] }, { name: null, components: [{ name: 'Sitio web', state: 'DEGRADED' }] }]);
    expect(content.open[0]?.components).toEqual([{ name: 'Sitio web', systemName: null, impact: 'DEGRADED' }]);
  });

  it('says whose a component is only when it shows more than one system', async () => {
    const login = component('iBuilder', 'Ingreso');
    component('IConstruye', 'Compras');
    turnOn(null, 'iBuilder');
    await incident('Falla el ingreso', [[login, 'DOWN']]);
    expect((await shown('general')).open[0]?.components[0]?.systemName).toBeNull();
    turnOn('IConstruye');
    expect((await shown('general')).open[0]?.components[0]?.systemName).toBe('iBuilder');
  });

  it('is not there while it has no component to show', async () => {
    groupOf('Vacío');
    const old = component('Antiguo', 'Módulo');
    turnOn(null, 'Vacío', 'Antiguo');
    await post(await incident('Falla antigua', [[old, 'DOWN']]), 'RESOLVED');
    catalog.deleteComponent(old, true, ctx()).unwrap();
    expect([(await open('vacio')).kind, (await open('antiguo')).kind, (await open('general')).kind]).toEqual(['UNAVAILABLE', 'UNAVAILABLE', 'UNAVAILABLE']);
    component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    expect(JSON.stringify(await shown('general'))).not.toContain('Antiguo');
    catalog.deleteGroup(groupOf('Antiguo'), ctx()).unwrap(); // archived: it still names what it had
    expect([(await open('antiguo')).kind, titles(await shown('general'))]).toEqual(['UNAVAILABLE', [[], [], []]]);
  });

  it('says of each component the worst that was told of it, and a maintenance only while it is under way', async () => {
    const [login, docs, app, mail] = [component('iBuilder', 'Ingreso'), component('iBuilder', 'Documentos'), component('iBuilder', 'App'), component('iBuilder', 'Correo')];
    turnOn('iBuilder');
    await incident('Lento', [[login, 'DEGRADED'], [mail, 'DEGRADED']]);
    await incident('Caído', [[login, 'DOWN']]);
    await maintenance('De mañana', app, 24);
    await post(await maintenance('De ahora', docs, 1), 'IN_PROGRESS');
    expect((await shown('ibuilder')).systems[0]?.components.map(({ state }) => state)).toEqual(['DOWN', 'MAINTENANCE', 'OPERATIONAL', 'DEGRADED']);
  });

  it('puts first what happens now, the incidents before the maintenances, and then what is to come by its hour', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    await post(await maintenance('Ya empezó', login, 1), 'IN_PROGRESS');
    await incident('Primero', [[login, 'DOWN']]);
    await maintenance('Pasado mañana', login, 48);
    await maintenance('Mañana', login, 24);
    await incident('Segundo', [[login, 'DOWN']]);
    expect(titles(await shown('ibuilder'))).toEqual([['Segundo', 'Primero', 'Ya empezó'], ['Mañana', 'Pasado mañana'], []]);
  });

  it('keeps a maintenance to itself until its day, and for good when it is called off before', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    await maintenance('Desde mañana', login, 72, { from: 24 });
    await post(await maintenance('No se hará', login, 72, { from: 24 }), 'FINISHED');
    expect(titles(await shown('ibuilder'))).toEqual([[], [], []]);
    clock.advance({ seconds: DAY });
    expect(titles(await shown('ibuilder'))).toEqual([[], ['Desde mañana'], []]);
  });

  it('keeps for 90 days what is over, the last one that happened first, with when it began and ended', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    const start = clock.now();
    const planned = await maintenance('Hecha', login, 1);
    const off = await maintenance('Suspendida', login, 48);
    const long = await incident('Larga', [[login, 'DOWN']], { startedAt: inHours(-2) }); // the last one that was told, and the first one that began
    clock.advance({ seconds: HOUR });
    await post(planned, 'IN_PROGRESS');
    clock.advance({ seconds: HOUR });
    await post(planned, 'FINISHED');
    const finished = clock.now();
    clock.advance({ seconds: HOUR });
    await post(off, 'FINISHED');
    const calledOff = clock.now();
    clock.advance({ seconds: HOUR });
    await post(long, 'RESOLVED');
    const solved = clock.now();
    const { past } = await shown('ibuilder');
    expect(past.map(({ title, startedAt, closedAt }) => [title, startedAt, closedAt])).toEqual([
      ['Suspendida', null, calledOff], // it never began: only the day somebody said so
      ['Hecha', new Date(start.getTime() + HOUR * 1000), finished],
      ['Larga', new Date(start.getTime() - 2 * HOUR * 1000), solved],
    ]);
    clock.advance({ seconds: 90 * DAY - 4 * HOUR - 1 }); // the end of the 90th day, that one included
    expect(titles(await shown('ibuilder'))[2]).toHaveLength(3);
    clock.advance({ seconds: 1 });
    expect(titles(await shown('ibuilder'))[2]).toEqual([]);
  });

  it('tells what is over while its last day is one of the 90 of its zone, the same in the list as in the bars', async () => {
    const waitFor = (moment: string) => clock.advance({ milliseconds: Date.parse(moment) - clock.now().getTime() });
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    pages.configure({ timeZone: 'America/Santiago', history: 'BARS' }, ctx()).unwrap();
    const told = async () => {
      const { past, systems } = await shown('ibuilder');
      return [past.length, systems[0]?.components[0]?.days?.filter((day) => day === 'DOWN').length];
    };
    waitFor('2026-02-15T03:05:00Z');
    const bulletinId = await incident('Falla', [[login, 'DOWN']]);
    waitFor('2026-02-15T03:10:00Z');
    await post(bulletinId, 'RESOLVED'); // ten minutes into the 15th of February in Chile
    waitFor('2026-05-16T03:59:59Z'); // the last second of the 15th of May: a day of April had 25 hours, so more than 90 times 24 went by
    expect(await told()).toEqual([1, 1]);
    clock.advance({ seconds: 1 });
    expect(await told()).toEqual([0, 0]);
  });

  it('goes on naming in what is over a component that is not there any more', async () => {
    const [login] = [component('iBuilder', 'Ingreso'), component('iBuilder', 'App')];
    turnOn('iBuilder');
    await post(await incident('Falla', [[login, 'DOWN']]), 'RESOLVED');
    catalog.deleteComponent(login, true, ctx()).unwrap();
    const { systems, past } = await shown('ibuilder');
    expect([systems[0]?.components.map(({ name }) => name), past[0]?.components]).toEqual([['App'], [{ name: 'Ingreso', systemName: null, impact: 'DOWN' }]]);
  });

  // What the panel says before anybody reads the page (`GetBulletin`) and what the page shows are one rule.
  it('tells each bulletin exactly where it is said that it does', async () => {
    const [login, old, buy, web] = [component('iBuilder', 'Ingreso'), component('iBuilder', 'Módulo'), component('IConstruye', 'Compras'), component(null, 'Sitio web')];
    const [gone, secret] = [component('Antiguo', 'Planillas'), component('Interno', 'Sueldos')];
    component(null, 'Correo');
    turnOn('iBuilder', 'IConstruye', 'Antiguo', null);
    for (const [title, componentIds] of [['De uno', [login]], ['De varios', [buy, login, secret]], ['Sin grupo', [web]], ['Archivado', [old]], ['De un grupo sin nada', [gone]], ['Apagado', [secret]]] as const)
      await incident(title, componentIds.map((componentId) => [componentId, 'DOWN']));
    await incident('Del Norte', [[login, 'DOWN']], { audience: NORTH });
    for (const archived of [old, gone]) catalog.deleteComponent(archived, true, ctx()).unwrap();
    const nameOf = (componentId: string) => catalog.toSnapshot().components.find(({ id }) => id === componentId)?.name;
    for (const showsUngrouped of [false, true]) {
      pages.configure({ showsUngrouped }, ctx()).unwrap();
      for (const [slug, groupId] of [['ibuilder', groupOf('iBuilder')], ['iconstruye', groupOf('IConstruye')], ['general', null]] as const) {
        const { open: told } = await shown(slug);
        const said = (await store.openInFull()).flatMap((bulletin) =>
          statusPagesOf({ pages, catalog: catalog.toSnapshot() }, bulletin).filter((page) => page.groupId === groupId && page.shown).map(({ componentIds }) => [bulletin.title, componentIds.map(nameOf)]),
        );
        expect(said, `${slug} ${String(showsUngrouped)}`).toEqual(told.map(({ title, components }) => [title, components.map(({ name }) => name)]));
        expect(said.length, slug).toBeGreaterThan(0);
      }
    }
  });

  it('shows once, as resolved, what is resolved between its two readings', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    const bulletinId = await incident('Falla', [[login, 'DOWN']]);
    await shown('ibuilder'); // keeps the catalog and the pages
    const racing = { openInFull: async () => { const before = await store.openInFull(); await post(bulletinId, 'RESOLVED'); return before; }, closedSince: (since: Date) => store.closedSince(since) };
    const view = await new GetStatusPage({ pages: stored, catalogs, reader: racing, appearances: { appearanceOf: () => Promise.resolve(LOOK) }, links: LINKS, clock }).execute({ tenantId: TEST_TENANT_ID, address: at('ibuilder'), acceptLanguage: undefined });
    expect(view.kind === 'PAGE' && [titles(view.content), view.content.systems[0]?.components]).toEqual([[[], [], ['Falla']], [{ name: 'Ingreso', state: 'OPERATIONAL' }]]);
  });

  it('answers what anybody reads and nothing of who wrote it, whom it is for or since when it is seen', async () => {
    const login = component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    pages.configure({ timeZone: 'America/Santiago' }, ctx()).unwrap();
    const bulletinId = await incident('No se puede ingresar', [[login, 'DOWN']]);
    const startedAt = clock.now();
    const bulletin = (await store.findById(bulletinId)).unwrap();
    bulletin.correct(bulletin.toSnapshot().updates[0]!.id, 'Lo revisamos', ctx()).unwrap();
    await store.save(bulletin);
    clock.advance({ seconds: 60 });
    await post(bulletinId, 'IDENTIFIED', 'Ya sabemos qué es');
    expect(await open('ibuilder', 'en-US,es')).toEqual({
      kind: 'PAGE', locale: 'en', now: clock.now(), appearance: { ...LOOK, timeZone: 'America/Santiago' }, url: 'https://desk.test/v1/public/status/ibuilder',
      content: {
        name: 'iBuilder', systems: [{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'DOWN' }] }], scheduled: [], past: [],
        open: [
          {
            kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ name: 'Ingreso', systemName: null, impact: 'DOWN' }], startedAt, schedule: null, closedAt: null,
            updates: [{ stage: 'IDENTIFIED', text: 'Ya sabemos qué es', at: clock.now(), edited: false }, { stage: 'INVESTIGATING', text: 'Lo revisamos', at: startedAt, edited: true }],
          },
        ],
      },
    });
  });

  it('leads from the address it had to the one it has, while the page is on', async () => {
    component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    move('iBuilder', 'obras');
    const moved = { kind: 'MOVED', url: 'https://desk.test/v1/public/status/obras' };
    expect([await open('ibuilder'), await open('Obras')]).toEqual([moved, moved]);
    pages.turnOff(groupOf('iBuilder'), ctx());
    expect((await open('ibuilder')).kind).toBe('UNAVAILABLE');
  });

  it('answers at its domain, alone there or with its ending, and leads there from any other address it had', async () => {
    component('iBuilder', 'Ingreso');
    component('IConstruye', 'Compras');
    turnOn('iBuilder', 'IConstruye');
    move('iBuilder', null, OWN);
    move('IConstruye', 'compras', SHARED);
    expect(await open(null, undefined, OWN)).toMatchObject({ kind: 'PAGE', url: `https://${OWN}/`, content: { name: 'iBuilder' } });
    expect(await open('compras', undefined, SHARED)).toMatchObject({ kind: 'PAGE', url: `https://${SHARED}/compras`, content: { name: 'IConstruye' } });
    expect([await open('ibuilder'), await open('Compras', undefined, SHARED)]).toEqual([{ kind: 'MOVED', url: `https://${OWN}/` }, { kind: 'MOVED', url: `https://${SHARED}/compras` }]);
    // The domain of a system says nothing of another one, not even where it is.
    for (const nothing of [await open('compras', undefined, OWN), await open(null, undefined, SHARED), await open('ibuilder', undefined, SHARED), await open(null)]) expect(nothing).toEqual({ kind: 'UNAVAILABLE', locale: 'es' });
  });

  it('takes its logo from its own domain, because the page loads nothing from another site', async () => {
    component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    move('iBuilder', null, OWN);
    await open(null, undefined, OWN);
    const asked: unknown[] = [];
    const appearances = { appearanceOf: (...of: unknown[]) => { asked.push(of); return Promise.resolve(LOOK); } };
    const page = new GetStatusPage({ pages: stored, catalogs, reader: store, appearances, links: LINKS, clock });
    await page.execute({ tenantId: TEST_TENANT_ID, address: at(null, OWN), acceptLanguage: undefined });
    move('iBuilder', 'ibuilder');
    await open('ibuilder');
    await page.execute({ tenantId: TEST_TENANT_ID, address: at('ibuilder'), acceptLanguage: undefined });
    expect(asked).toEqual([[TEST_TENANT_ID, `https://${OWN}/`], [TEST_TENANT_ID, undefined]]);
  });

  it('does not lead from the address it had to a page that nobody would see', async () => {
    turnOn('Vacío');
    move('Vacío', 'obras');
    for (const slug of ['vacio', 'OBRAS', 'obras']) expect(await open(slug), slug).toEqual({ kind: 'UNAVAILABLE', locale: 'es' });
  });

  it('shows what it was turned on for, whatever widgets show it: one is not chosen by the other', async () => {
    const nowhere = { kind: 'SOME' as const, widgets: [] };
    const hidden = catalog.createGroup({ name: 'Obras', visibility: nowhere }, [], ctx()).unwrap();
    catalog.createComponent({ name: 'Planos', groupId: hidden }, [], ctx()).unwrap();
    catalog.createComponent({ name: 'Sitio web', groupId: null, visibility: nowhere }, [], ctx()).unwrap();
    turnOn(null, 'Obras');
    expect((await shown('general')).systems).toEqual([{ name: 'Obras', components: [{ name: 'Planos', state: 'OPERATIONAL' }] }]);
    pages.configure({ showsUngrouped: true }, ctx()).unwrap();
    expect((await shown('general')).systems[1]).toEqual({ name: null, components: [{ name: 'Sitio web', state: 'OPERATIONAL' }] });
  });

  describe('when everybody opens it at once', () => {
    /** The use case over what is stored, with how many times the bulletins were read. */
    const counted = (reader: () => ReturnType<InMemoryBulletinStore['openInFull']> = () => store.openInFull()) => {
      const reads = { count: 0 };
      const openInFull = () => {
        reads.count += 1;
        return reader();
      };
      const page = new GetStatusPage({ pages: stored, catalogs, reader: { openInFull, closedSince: (since) => store.closedSince(since) }, appearances: { appearanceOf: () => Promise.resolve(LOOK) }, links: LINKS, clock });
      return { reads, visit: (slug: string | null, acceptLanguage = 'es', tenantId = TEST_TENANT_ID as string, domain: string | null = null) => page.execute({ tenantId, address: at(slug, domain), acceptLanguage }) };
    };

    beforeEach(async () => {
      component('iBuilder', 'Ingreso');
      turnOn(null, 'iBuilder');
      await shown('ibuilder'); // keeps the catalog and the pages
    });

    it('is read once for all of them, and each one gets it in their language', async () => {
      const { reads, visit } = counted();
      const views = await Promise.all([visit('ibuilder', 'es'), visit('ibuilder', 'en'), visit('ibuilder', 'es')]);
      expect(views.map((view) => [view.kind, 'locale' in view && view.locale])).toEqual([['PAGE', 'es'], ['PAGE', 'en'], ['PAGE', 'es']]);
      expect(reads.count).toBe(1);
      await visit('ibuilder');
      expect(reads.count).toBe(2); // and nothing of it is kept for whoever comes later
    });

    it('is read apart from the other pages, and from those of another organization', async () => {
      const { reads, visit } = counted();
      const [own, general, other] = await Promise.all([visit('ibuilder'), visit('general'), visit('ibuilder', 'es', OTHER_TENANT_ID)]);
      expect([own.kind === 'PAGE' && own.content.name, general.kind === 'PAGE' && general.content.name, other.kind]).toEqual(['iBuilder', null, 'UNAVAILABLE']);
      expect(reads.count).toBe(2);
    });

    it('is read apart from whatever is at another domain', async () => {
      move('iBuilder', 'obras', SHARED);
      await open('obras', undefined, SHARED); // keeps it
      const { visit } = counted();
      const views = await Promise.all([visit('obras', 'es', TEST_TENANT_ID, SHARED), visit('obras', 'es', TEST_TENANT_ID, OWN), visit('obras')]);
      expect(views.map(({ kind }) => kind)).toEqual(['PAGE', 'UNAVAILABLE', 'MOVED']);
    });

    it('is read again after a reading that failed', async () => {
      let fails = true;
      const { visit } = counted(() => (fails ? Promise.reject(new Error('the store is away')) : store.openInFull()));
      const both = await Promise.allSettled([visit('ibuilder'), visit('ibuilder')]);
      expect(both.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      fails = false;
      expect((await visit('ibuilder')).kind).toBe('PAGE');
    });
  });

  describe('told as bars', () => {
    /** The days that are not quiet of each component, by how many ago they were. */
    const marked = async (slug: string) =>
      Object.fromEntries((await shown(slug)).systems.flatMap(({ components }) => components.map(({ name, days }) => [name, days && Object.fromEntries(days.flatMap((state, i) => (state === 'OPERATIONAL' ? [] : [[days.length - 1 - i, state]])))])));

    it('says how each component was on each of the last 90 days, once somebody chooses it', async () => {
      const [login, app] = [component('iBuilder', 'Ingreso'), component('iBuilder', 'App')];
      turnOn('iBuilder');
      await post(await incident('Falla', [[login, 'DOWN']]), 'RESOLVED');
      clock.advance({ seconds: 3 * DAY });
      await incident('Lento', [[login, 'DEGRADED'], [app, 'DEGRADED']]);
      expect(await marked('ibuilder')).toEqual({ Ingreso: undefined, App: undefined });
      pages.configure({ history: 'BARS' }, ctx()).unwrap();
      expect(await marked('ibuilder')).toEqual({ Ingreso: { 3: 'DOWN', 0: 'DEGRADED' }, App: { 0: 'DEGRADED' } });
      expect((await shown('ibuilder')).systems[0]?.components[0]?.days).toHaveLength(90);
    });

    it('marks no day with what the page does not show', async () => {
      const [build, buy] = [component('iBuilder', 'Ingreso'), component('IConstruye', 'Compras')];
      turnOn('iBuilder', 'IConstruye');
      pages.configure({ history: 'BARS' }, ctx()).unwrap();
      await incident('Falla del Norte', [[build, 'DOWN']], { audience: NORTH });
      await incident('Fallan las compras', [[buy, 'DOWN']]);
      expect([await marked('ibuilder'), await marked('iconstruye')]).toEqual([{ Ingreso: {} }, { Compras: { 0: 'DOWN' } }]);
    });

    it('begins each day at the midnight of the page', async () => {
      const login = component('iBuilder', 'Ingreso');
      turnOn('iBuilder');
      pages.configure({ history: 'BARS' }, ctx()).unwrap();
      const midnight = new Date(clock.now()).setUTCHours(24, 0, 0, 0);
      clock.advance({ seconds: (midnight - clock.now().getTime()) / 1000 + HOUR }); // one in the morning in UTC, the evening before in Santiago
      await post(await incident('Falla', [[login, 'DOWN']]), 'RESOLVED');
      clock.advance({ seconds: 12 * HOUR });
      expect(await marked('ibuilder')).toEqual({ Ingreso: { 0: 'DOWN' } });
      pages.configure({ timeZone: 'America/Santiago' }, ctx()).unwrap();
      expect(await marked('ibuilder')).toEqual({ Ingreso: { 1: 'DOWN' } });
    });
  });

  it('writes its hours in UTC while no zone was chosen', async () => {
    component('iBuilder', 'Ingreso');
    turnOn('iBuilder');
    const view = await open('ibuilder');
    expect(view.kind === 'PAGE' && view.appearance.timeZone).toBe('UTC');
  });
});
