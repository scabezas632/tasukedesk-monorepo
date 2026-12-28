import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryStatusPagesRepository } from '../../../../test/in-memory/in-memory-status-pages.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Err } from '../../../shared/kernel/result.js';
import type { Audience } from '../../domain/audience.js';
import { Bulletin } from '../../domain/bulletin.js';
import { MonitoringConnection } from '../../domain/monitoring-connection.js';
import { ComponentGroupNotFoundError, ServiceCatalogNotAllowedError } from '../../domain/service-catalog.errors.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import { InvalidStatusPageDataError, StatusPageAddressTakenError } from '../../domain/status-pages.errors.js';
import type { StatusPagesSettings } from '../../domain/status-pages.js';
import { ServiceCatalogPolicy } from '../service-catalog.policy.js';
import { ChangeStatusPageAddress, ConfigureStatusPages, SwitchStatusPage } from '../status-pages-administration.js';
import type { StatusPagesAdministrationDeps } from '../status-pages-administration.js';
import { GetStatusPages, PreviewStatusPage } from '../status-pages-reading.js';
import type { StatusPagesReadingDeps } from '../status-pages-reading.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, memberships: [], teamIds: [], ...over,
});
const admin = agent({ tenantAdmin: true });
const viewer = agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] });
const productAdmin = agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
const publisher = agent({ bulletinPublisher: true });
const dojoOnly = agent({ knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] });
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: PRODUCT, productId: PRODUCT, companyScope: false };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: PRODUCT, scopes: ['tickets:read'] };
const BASE = 'https://desk.test/v1/public/status/';
const [OWN, SHARED] = ['status.ibuilder.com', 'status.example.com'];
/** A page without a domain, at this ending. */
const at = (slug: string) => ({ slug, domain: null, alone: false, url: `${BASE}${slug}` });
const LOOK = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, logo: { light: 'https://desk.test/logo', dark: null } };
const NOTHING = { state: 'OPERATIONAL', openCount: 0, closedCount: 0 };

describe('the public status pages, for the panel (ADR-0173 §8, §9)', () => {
  let store: InMemoryBulletinStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let pages: InMemoryStatusPagesRepository;
  let clock: FakeClock;
  let connections: InMemoryMonitoringStore;
  let deps: StatusPagesReadingDeps & StatusPagesAdministrationDeps;
  /** The groups and the components, by name. */
  let ids: Record<string, string>;
  /** Those of the installation: none, until a test says which. */
  let domains: readonly string[];
  const ctx = () => deps.contexts.create({ actor: admin });
  const changeCatalog = async (change: (catalog: ServiceCatalog) => void): Promise<void> => {
    const catalog = (await catalogs.findByTenant(TEST_TENANT_ID)).unwrapOr(ServiceCatalog.open(TEST_TENANT_ID));
    change(catalog);
    (await catalogs.save(catalog)).unwrap();
  };

  beforeEach(async () => {
    [store, catalogs, pages, clock, ids] = [new InMemoryBulletinStore(), new InMemoryServiceCatalogRepository(), new InMemoryStatusPagesRepository(), new FakeClock(), {}];
    connections = new InMemoryMonitoringStore();
    domains = [];
    const links = { get domains() { return domains; }, baseOf: (_: string, domain: string | null) => Promise.resolve(domain === null ? BASE : `https://${domain}/`) };
    deps = {
      pages, catalogs, reader: store, connections, appearances: { appearanceOf: () => Promise.resolve(LOOK) }, links, clock,
      policy: new ServiceCatalogPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
    await changeCatalog((catalog) => {
      for (const name of ['iBuilder', 'IConstruye', 'Vacío']) ids[name] = catalog.createGroup({ name, visibility: { kind: 'ALL' } }, [], ctx()).unwrap();
      for (const [name, group] of [['Ingreso', 'iBuilder'], ['Asistencia', 'iBuilder'], ['Compras', 'IConstruye']] as const) ids[name] = catalog.createComponent({ name, groupId: ids[group]! }, [], ctx()).unwrap();
      ids['Sitio web'] = catalog.createComponent({ name: 'Sitio web', groupId: null, visibility: { kind: 'ALL' } }, [], ctx()).unwrap();
    });
  });

  const told = async (kind: 'INCIDENT' | 'MAINTENANCE', component: string, { audience = { kind: 'ALL' }, closed = false }: { audience?: Audience; closed?: boolean } = {}): Promise<void> => {
    const base = { title: 'Aviso', audience, text: 'Lo revisamos' };
    const startsAt = new Date(clock.now().getTime() + 3_600_000);
    const input =
      kind === 'INCIDENT'
        ? { ...base, kind, components: [{ componentId: ids[component]!, impact: 'DOWN' as const }], startedAt: null, stage: 'INVESTIGATING' as const }
        : { ...base, kind, components: [{ componentId: ids[component]! }], schedule: { startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), visibleFrom: null } };
    const bulletin = Bulletin.draft(input, { component: () => true, company: () => true }, ctx()).unwrap();
    bulletin.publish(() => true, ctx()).unwrap();
    if (closed) bulletin.post({ stage: kind === 'INCIDENT' ? 'RESOLVED' : 'FINISHED', text: 'Listo' }, ctx()).unwrap();
    (await store.save(bulletin)).unwrap();
  };
  const read = async (actor: ActorRef = viewer) => (await new GetStatusPages(deps).execute({ actor })).unwrap();
  const group = async (name: string) => (await read()).groups.find((one) => one.name === name)!;
  const turn = (name: string | null, on: boolean, timeZone?: string) => new SwitchStatusPage(deps).execute({ actor: admin, groupId: name === null ? null : (ids[name] ?? name), on, timeZone });
  const move = (name: string | null, slug: string | null, domain: string | null = null) => new ChangeStatusPageAddress(deps).execute({ actor: admin, groupId: name === null ? null : (ids[name] ?? name), domain, slug });
  const configure = (settings: StatusPagesSettings) => new ConfigureStatusPages(deps).execute({ actor: admin, ...settings });
  const preview = (name: string | null, actor: ActorRef = viewer, acceptLanguage?: string) => new PreviewStatusPage(deps).execute({ actor, groupId: name === null ? null : (ids[name] ?? name), acceptLanguage });

  it.each([['the administrator of the organization', admin], ['a Lector of a product', viewer], ['a product administrator', productAdmin], ['a Publicador', publisher]])('lets %s read them and see how one looks', async (_, actor) => {
    expect((await read(actor)).groups).toHaveLength(3);
    expect((await preview('iBuilder', actor)).unwrap().shown?.content.name).toBe('iBuilder');
  });

  it.each([['an agent with only Dojo roles', dojoOnly], ['an agent without a role', agent()], ['a customer', contact], ['an API key', service]])('does not let %s read them', async (_, actor) => {
    for (const refused of [await new GetStatusPages(deps).execute({ actor }), await preview('iBuilder', actor)]) expect(refused.unwrapErr()).toBeInstanceOf(ServiceCatalogNotAllowedError);
  });

  it.each([['a Lector', viewer], ['a product administrator', productAdmin], ['a Publicador', publisher], ['an agent with only Dojo roles', dojoOnly], ['a customer', contact], ['an API key', service]])('lets %s change nothing', async (_, actor) => {
    const writes = [
      new SwitchStatusPage(deps).execute({ actor, groupId: ids['iBuilder']!, on: true }),
      new SwitchStatusPage(deps).execute({ actor, groupId: PRODUCT, on: false }), // no such group: the policy answers before any lookup
      new ChangeStatusPageAddress(deps).execute({ actor, groupId: null, domain: null, slug: 'x' }),
      new ConfigureStatusPages(deps).execute({ actor, showsUngrouped: true }),
    ];
    for (const result of await Promise.all(writes)) expect(result.unwrapErr()).toBeInstanceOf(ServiceCatalogNotAllowedError);
    expect([pages.outbox, (await pages.findByTenant(TEST_TENANT_ID)).isNone()]).toEqual([[], true]);
  });

  it('starts with all of them off, and says the address that each one will have and what it would show', async () => {
    expect(await read()).toEqual({
      baseUrl: BASE, domains: [], timeZone: null, history: 'LIST', monitored: false,
      general: { on: false, ...at('general'), components: [], ...NOTHING },
      groups: [
        { id: ids['iBuilder'], name: 'iBuilder', on: false, ...at('ibuilder'), components: ['Ingreso', 'Asistencia'], ...NOTHING },
        { id: ids['IConstruye'], name: 'IConstruye', on: false, ...at('iconstruye'), components: ['Compras'], ...NOTHING },
        { id: ids['Vacío'], name: 'Vacío', on: false, ...at('vacio'), components: [], ...NOTHING },
      ],
      ungrouped: { shown: false, components: ['Sitio web'] },
    });
  });

  it('has none for an organization that never defined a component', async () => {
    catalogs.clear();
    expect(await read()).toMatchObject({ general: { on: false, slug: 'general' }, groups: [], ungrouped: { shown: false, components: [] } });
    expect((await preview(null)).unwrap()).toEqual({ locale: 'es', shown: undefined });
  });

  it('says of each page how many bulletins it shows and how it is, and never counts one that it will not show', async () => {
    await told('INCIDENT', 'Ingreso');
    await told('MAINTENANCE', 'Asistencia');
    await told('INCIDENT', 'Asistencia', { closed: true });
    await told('INCIDENT', 'Compras', { audience: { kind: 'SOME', companyIds: [PRODUCT] } });
    expect(await group('iBuilder')).toMatchObject({ on: false, state: 'DOWN', openCount: 2, closedCount: 1 });
    expect(await group('IConstruye')).toMatchObject(NOTHING);
    expect((await read()).general).toMatchObject({ components: [], ...NOTHING });
    (await turn('iBuilder', true)).unwrap();
    expect((await read()).general).toMatchObject({ on: false, components: ['Ingreso', 'Asistencia'], state: 'DOWN', openCount: 2, closedCount: 1 });
  });

  it('turns a page on and off by itself, and keeps its address', async () => {
    (await turn('iBuilder', true)).unwrap();
    expect([(await group('iBuilder')).on, (await group('IConstruye')).on, (await read()).general.on]).toEqual([true, false, false]);
    await changeCatalog((catalog) => catalog.updateGroup(ids['iBuilder']!, { name: 'Obras', visibility: { kind: 'ALL' } }, [], ctx()).unwrap());
    (await turn('iBuilder', false)).unwrap();
    expect(await group('Obras')).toMatchObject({ on: false, slug: 'ibuilder' });
    (await turn(null, true)).unwrap();
    expect((await read()).general.on).toBe(true);
    expect(pages.outbox.map(({ type, payload }) => [type, payload])).toEqual([
      ['bulletins.status-page-turned-on', { componentGroupId: ids['iBuilder'] }],
      ['bulletins.status-page-turned-off', { componentGroupId: ids['iBuilder'] }],
      ['bulletins.status-page-turned-on', { componentGroupId: null }],
    ]);
  });

  it('writes its hours in the zone of whoever turns on the first one, and later in the one that is chosen', async () => {
    expect((await turn('iBuilder', true, 'Mars/Olympus')).unwrapErr()).toMatchObject({ code: 'INVALID_STATUS_PAGE_DATA', field: 'timeZone' });
    expect((await group('iBuilder')).on).toBe(false);
    (await turn('iBuilder', true, 'America/Santiago')).unwrap();
    (await turn('IConstruye', true, 'Europe/Madrid')).unwrap();
    expect((await read()).timeZone).toBe('America/Santiago');
    (await configure({ timeZone: 'America/Lima' })).unwrap();
    expect((await read()).timeZone).toBe('America/Lima');
    // Nobody turned one on: whoever turns one off says no zone.
    pages.clear();
    (await turn('iBuilder', false, 'Europe/Madrid')).unwrap();
    expect((await read()).timeZone).toBeNull();
  });

  it('shows the components without a group in the general page once it is told to', async () => {
    (await configure({ showsUngrouped: true })).unwrap();
    expect(await read()).toMatchObject({ general: { components: ['Sitio web'] }, ungrouped: { shown: true, components: ['Sitio web'] } });
    (await configure({})).unwrap();
    expect((await read()).ungrouped.shown).toBe(true);
    expect((await configure({ timeZone: 'nowhere' })).unwrapErr()).toBeInstanceOf(InvalidStatusPageDataError);
  });

  it('tells the last 90 days of every page as it is chosen, in the one that is seen before turning it on too', async () => {
    const drawn = async () => (await preview('iBuilder')).unwrap().shown?.content.systems[0]?.components.map(({ days }) => days?.length);
    expect(await drawn()).toEqual([undefined, undefined]);
    (await configure({ history: 'BARS' })).unwrap();
    expect([(await read()).history, await drawn()]).toEqual(['BARS', [90, 90]]);
    (await configure({ history: 'LIST' })).unwrap();
    expect([(await read()).history, await drawn()]).toEqual(['LIST', [undefined, undefined]]);
  });

  it('says whether there is a monitoring connected, which is when the bars are worth it', async () => {
    const connection = MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'Producción', key: { prefix: '0123456789abcdef', secretHash: 'a'.repeat(64) }, createdBy: PRODUCT }, ctx()).unwrap();
    (await connections.save(connection)).unwrap();
    expect((await read()).monitored).toBe(true);
    const stored = (await connections.findById(connection.id)).unwrap();
    stored.revoke(ctx());
    (await connections.save(stored)).unwrap();
    expect((await read()).monitored).toBe(false);
  });

  it('changes the address of a page, on or not, unless it cannot be one or another page has it', async () => {
    (await move('iBuilder', 'obras')).unwrap();
    expect(await group('iBuilder')).toMatchObject({ on: false, ...at('obras') });
    (await turn('iBuilder', true)).unwrap();
    expect((await move('IConstruye', 'obras')).unwrapErr()).toBeInstanceOf(StatusPageAddressTakenError);
    expect((await move(null, 'Mal escrita')).unwrapErr()).toBeInstanceOf(InvalidStatusPageDataError);
    expect((await read()).general.slug).toBe('general');
  });

  it('puts a page at one of the domains of the installation, where it said that it would be', async () => {
    domains = [SHARED, OWN];
    const there = async () => {
      const { general, groups, domains: names } = await read();
      return [names, ...[general, ...groups].map(({ url, domain, alone, slug }) => [url, domain, alone, slug])];
    };
    const proposed = [[SHARED, OWN], [`https://${SHARED}/`, SHARED, true, 'general'], [`https://${OWN}/`, OWN, true, 'ibuilder'], [`https://${SHARED}/iconstruye`, SHARED, false, 'iconstruye'], [`https://${SHARED}/vacio`, SHARED, false, 'vacio']];
    expect(await there()).toEqual(proposed);
    for (const page of [null, 'iBuilder', 'IConstruye']) (await turn(page, true)).unwrap();
    expect(await there()).toEqual(proposed);
    expect((await move('IConstruye', null, SHARED)).unwrapErr()).toMatchObject({ code: 'STATUS_PAGE_ADDRESS_TAKEN', field: 'domain' });
    expect((await move('IConstruye', 'x', 'status.example.org')).unwrapErr()).toMatchObject({ code: 'INVALID_STATUS_PAGE_DATA', field: 'domain' });
    (await move('IConstruye', 'compras', OWN)).unwrap();
    expect(await group('IConstruye')).toMatchObject({ url: `https://${OWN}/compras`, domain: OWN, alone: false, slug: 'compras' });
  });

  it('gives a page the address that another one had before it took the domain alone, and leaves that one there', async () => {
    domains = [SHARED];
    for (const page of [null, 'iBuilder']) (await turn(page, true)).unwrap();
    (await move(null, 'general', SHARED)).unwrap();
    (await move('iBuilder', null, SHARED)).unwrap();
    (await move(null, 'ibuilder', SHARED)).unwrap();
    expect([(await read()).general.url, (await group('iBuilder'))?.url]).toEqual([`https://${SHARED}/ibuilder`, `https://${SHARED}/`]);
  });

  it('says that a page is without its domain while the installation does not have it', async () => {
    domains = [OWN];
    (await turn('iBuilder', true)).unwrap();
    domains = [];
    expect(await group('iBuilder')).toMatchObject({ on: true, ...at('ibuilder') });
  });

  it('knows no page of a group that is not there, however its id is written', async () => {
    for (const nobody of [PRODUCT, 'not-an-id', 'general']) {
      for (const result of [await turn(nobody, true), await turn(nobody, false), await move(nobody, 'x'), await preview(nobody)]) expect(result.unwrapErr(), nobody).toBeInstanceOf(ComponentGroupNotFoundError);
    }
    // An id with letters: those of the fake generator are counters.
    const lettered = '00000000-0000-7000-8000-00000000abcd';
    catalogs.clear();
    (await catalogs.save(ServiceCatalog.fromSnapshot({ id: TEST_TENANT_ID, version: 0, groups: [{ id: lettered, name: 'iBuilder', visibility: { kind: 'ALL' }, archived: false }], components: [] }))).unwrap();
    (await turn(lettered.toUpperCase(), true)).unwrap();
    expect(await group('iBuilder')).toMatchObject({ id: lettered, on: true });
  });

  it('has no page for a group that was archived, nor says a component that was', async () => {
    (await turn('IConstruye', true)).unwrap();
    await changeCatalog((catalog) => {
      for (const name of ['Compras', 'Sitio web']) catalog.deleteComponent(ids[name]!, true, ctx()).unwrap(); // a bulletin names them
      catalog.deleteGroup(ids['IConstruye']!, ctx()).unwrap();
    });
    expect(await read()).toMatchObject({ general: { components: [] }, groups: [{ name: 'iBuilder' }, { name: 'Vacío' }], ungrouped: { components: [] } });
    expect((await turn('IConstruye', false)).unwrapErr()).toBeInstanceOf(ComponentGroupNotFoundError);
  });

  it('frees the address of a group that was deleted for one that is named the same', async () => {
    (await turn('Vacío', true)).unwrap();
    await changeCatalog((catalog) => {
      catalog.deleteGroup(ids['Vacío']!, ctx()).unwrap();
      ids['Otro'] = catalog.createGroup({ name: 'Vacío', visibility: { kind: 'ALL' } }, [], ctx()).unwrap();
    });
    expect((await read()).groups.map(({ id, slug, on }) => [id, slug, on]).at(-1)).toEqual([ids['Otro'], 'vacio', false]);
    expect((await turn('Vacío', false)).unwrapErr()).toBeInstanceOf(ComponentGroupNotFoundError);
    (await turn('Otro', true)).unwrap();
    expect(await group('Vacío')).toMatchObject({ id: ids['Otro'], slug: 'vacio', on: true });
  });

  it('keeps nothing when nothing changes, and says so when somebody else changed them meanwhile', async () => {
    (await turn('iBuilder', false)).unwrap();
    expect((await pages.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
    pages.save = () => Promise.resolve(Err(new ConcurrencyError('StatusPages', TEST_TENANT_ID)));
    expect((await turn('iBuilder', true)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
  });

  it('shows how a page looks before it is on, in the language that is asked for', async () => {
    await told('INCIDENT', 'Ingreso');
    (await configure({ timeZone: 'America/Santiago' })).unwrap();
    const { locale, shown } = (await preview('iBuilder', viewer, 'en')).unwrap();
    expect([locale, shown?.locale, shown?.appearance, shown?.content.open.map(({ title }) => title)]).toEqual(['en', 'en', { ...LOOK, timeZone: 'America/Santiago' }, ['Aviso']]);
    expect((await preview('Vacío')).unwrap()).toEqual({ locale: 'es', shown: undefined });
    expect((await preview(null)).unwrap().shown).toBeUndefined();
    (await turn('IConstruye', true)).unwrap();
    expect((await preview(null)).unwrap().shown?.content.systems.map(({ name }) => name)).toEqual(['IConstruye']);
    expect(pages.outbox.map(({ type }) => type)).toEqual(['bulletins.status-pages-configured', 'bulletins.status-page-turned-on']);
  });
});
