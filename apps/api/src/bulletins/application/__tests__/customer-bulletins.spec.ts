import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCustomers } from '../../../../test/in-memory/in-memory-bulletin-customers.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { Audience } from '../../domain/audience.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { BulletinStage, ComponentImpact } from '../../domain/bulletin.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import type { Visibility, WidgetRef } from '../../domain/visibility.js';
import { ListCustomerBulletins } from '../customer-bulletins.js';

type Customer = Extract<ActorRef, { type: 'CONTACT' }>;
const id = (n: string) => `00000000-0000-7000-8000-0000000000${n}`;
const IBUILDER: WidgetRef = { kind: 'PRODUCT_GROUP', id: id('a1') };
const AGILICE: WidgetRef = { kind: 'PRODUCT', id: id('a2') };
const DESK: WidgetRef = { kind: 'PRODUCT', id: id('a3') };
const WIDGETS = [IBUILDER, AGILICE, DESK];
const only = (...widgets: WidgetRef[]): Visibility => ({ kind: 'SOME', widgets });
const contact = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: id('c1'), companyScope: false } as const;
const throughGroup = (groupId: string): Customer => ({ ...contact, groupId });
const throughProduct = (productId: string): Customer => ({ ...contact, productId });
const HOURS = 3600;
const [NORTH, SOUTH] = [id('e1'), id('e2')];
const forOnly = (...companyIds: string[]): Audience => ({ kind: 'SOME', companyIds });

describe('what a customer sees of the bulletins (ADR-0173 §3, §4)', () => {
  let store: InMemoryBulletinStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let catalog: ServiceCatalog;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let customers: InMemoryBulletinCustomers;
  const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id('f1'), tenantAdmin: true, memberships: [], teamIds: [] };
  const ctx = () => contexts.create({ actor: agent });
  const belongsTo = (companyId: string | null) => customers.put({ id: contact.contactId, displayName: 'Ana', companyId, knownIn: [] });

  beforeEach(() => {
    store = new InMemoryBulletinStore();
    catalogs = new InMemoryServiceCatalogRepository();
    catalog = ServiceCatalog.open(TEST_TENANT_ID);
    clock = new FakeClock();
    customers = new InMemoryBulletinCustomers();
    belongsTo(null);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  const component = (group: string, name: string, visibility: Visibility): string => {
    const known = catalog.toSnapshot().groups.find((g) => g.name === group)?.id;
    const groupId = known ?? catalog.createGroup({ name: group, visibility }, WIDGETS, ctx()).unwrap();
    return catalog.createComponent({ name, groupId }, WIDGETS, ctx()).unwrap();
  };
  const draft = async (title: string, components: Array<[string, ComponentImpact]>, audience: Audience = { kind: 'ALL' }) => {
    const bulletin = Bulletin.draft({ kind: 'INCIDENT', title, components: components.map(([componentId, impact]) => ({ componentId, impact })), audience, startedAt: null, stage: 'INVESTIGATING', text: `${title}: revisando` }, { component: () => true, company: () => true }, ctx()).unwrap();
    await store.save(bulletin);
    return bulletin.id;
  };
  const change = async (bulletinId: string, act: (bulletin: Bulletin) => { unwrap(): unknown }) => {
    const bulletin = (await store.findById(bulletinId)).unwrap();
    act(bulletin).unwrap();
    (await store.save(bulletin)).unwrap();
  };
  const incident = async (title: string, components: Array<[string, ComponentImpact]>, audience?: Audience) => {
    const bulletinId = await draft(title, components, audience);
    await change(bulletinId, (b) => b.publish(() => true, ctx()));
    return bulletinId;
  };
  const inHours = (hours: number): Date => new Date(clock.now().getTime() + hours * HOURS * 1000);
  /** Told now, for an hour that starts in so many, and seen since `from` hours or since now. */
  const maintenance = async (title: string, componentId: string, { starts, from, audience = { kind: 'ALL' } }: { starts: number; from?: number; audience?: Audience }) => {
    const schedule = { startsAt: inHours(starts), endsAt: inHours(starts + 1), visibleFrom: from === undefined ? null : inHours(from) };
    const bulletin = Bulletin.draft({ kind: 'MAINTENANCE', title, components: [{ componentId }], audience, schedule, text: `${title}: ampliamos` }, { component: () => true, company: () => true }, ctx()).unwrap();
    bulletin.publish(() => true, ctx()).unwrap();
    await store.save(bulletin);
    return bulletin.id;
  };
  const post = (bulletinId: string, stage: BulletinStage, text: string) => change(bulletinId, (b) => b.post({ stage, text }, ctx()));
  const seenBy = async (actor: Customer) => {
    if (catalog.hasChanges) {
      await catalogs.save(catalog);
      catalog = (await catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
    }
    return new ListCustomerBulletins({ reader: store, catalogs, customers, clock }).execute({ actor });
  };
  const titles = async (actor: Customer) => (await seenBy(actor)).map((b) => b.title);

  it('never shows the customers of a system a bulletin of another one', async () => {
    const [build, agile, both] = [component('iBuilder', 'Ingreso', only(IBUILDER)), component('Agilice', 'Ingreso', only(AGILICE)), component('Correo', 'Envío', only(IBUILDER, AGILICE))];
    await incident('Falla iBuilder', [[build, 'DOWN']]);
    await incident('Falla Agilice', [[agile, 'DOWN']]);
    await incident('Falla de correo', [[both, 'DEGRADED']]);
    expect(await titles(throughGroup(IBUILDER.id))).toEqual(['Falla de correo', 'Falla iBuilder']);
    expect(await titles(throughProduct(AGILICE.id))).toEqual(['Falla de correo', 'Falla Agilice']);
    expect(await titles(throughProduct(DESK.id))).toEqual([]);
    // The id of a product group says nothing as the id of a product, nor the other way round.
    expect([await titles(throughProduct(IBUILDER.id)), await titles(throughGroup(AGILICE.id))]).toEqual([[], []]);
  });

  it('shows what is for some companies only to their customers, and to nobody whose company Tasuke does not know', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    await incident('Para todas', [[login, 'DOWN']]);
    await incident('Solo Norte', [[login, 'DOWN']], forOnly(NORTH));
    await incident('Norte y Sur', [[login, 'DOWN']], forOnly(SOUTH, NORTH));
    const customer = throughGroup(IBUILDER.id);
    expect(await titles(customer)).toEqual(['Para todas']);
    // The scope of the token changes nothing: the company is the one Tasuke has, at each reading.
    expect(await titles({ ...customer, companyScope: true })).toEqual(['Para todas']);
    belongsTo(SOUTH);
    expect(await titles(customer)).toEqual(['Norte y Sur', 'Para todas']);
    belongsTo(NORTH);
    expect(await titles(customer)).toEqual(['Norte y Sur', 'Solo Norte', 'Para todas']);
    const read = JSON.stringify(await seenBy(customer));
    for (const secret of [NORTH, SOUTH, 'audience', 'compan']) expect(read, secret).not.toContain(secret);
  });

  it('asks for the widget too: the company alone shows nothing of another system', async () => {
    await incident('Falla Agilice', [[component('Agilice', 'Ingreso', only(AGILICE)), 'DOWN']], forOnly(NORTH));
    belongsTo(NORTH);
    expect([await titles(throughProduct(AGILICE.id)), await titles(throughGroup(IBUILDER.id))]).toEqual([['Falla Agilice'], []]);
  });

  it('keeps what was resolved from the other companies too', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    await incident('Para todas', [[login, 'DOWN']]);
    await post(await incident('Solo Norte', [[login, 'DOWN']], forOnly(NORTH)), 'RESOLVED', 'Listo');
    belongsTo(SOUTH);
    expect(await titles(throughProduct(DESK.id))).toEqual(['Para todas']);
  });

  it('asks who reads only when there is something to tell, and once', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    await draft('Borrador', [[login, 'DOWN']]);
    expect([await titles(throughProduct(DESK.id)), customers.asked]).toEqual([[], []]);
    await incident('Una', [[login, 'DOWN']]);
    await incident('Otra', [[login, 'DOWN']], forOnly(NORTH));
    expect([await titles(throughProduct(DESK.id)), customers.asked]).toEqual([['Una'], [contact.contactId]]);
  });

  it('tells a customer of which ones they said that it happens to them too, and of nobody else', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const [mine] = [await incident('Dicha', [[login, 'DOWN']]), await incident('No dicha', [[login, 'DOWN']])];
    customers.put({ id: id('c2'), displayName: 'Beto', companyId: null, knownIn: [] });
    await customers.markAffected({ contactId: contact.contactId, bulletinId: mine, at: clock.now() });
    const affected = async (contactId: string) => Object.fromEntries((await seenBy({ ...throughProduct(DESK.id), contactId })).map((b) => [b.title, b.affected]));
    expect([await affected(contact.contactId), await affected(id('c2'))]).toEqual([{ Dicha: true, 'No dicha': false }, { Dicha: false, 'No dicha': false }]);
  });

  it('names only the components that the widget shows, and the group only when it shows more than one', async () => {
    const [login, agile] = [component('iBuilder', 'Ingreso', only(IBUILDER, DESK)), component('Agilice', 'Ingreso', only(AGILICE, DESK))];
    component('Vacío', 'Solo aquí', only(AGILICE));
    await incident('Falla común', [[login, 'DOWN'], [agile, 'DEGRADED']]);
    expect((await seenBy(throughGroup(IBUILDER.id)))[0]?.components).toEqual([{ name: 'Ingreso', groupName: null, impact: 'DOWN' }]);
    expect((await seenBy(throughProduct(DESK.id)))[0]?.components).toEqual([{ name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN' }, { name: 'Ingreso', groupName: 'Agilice', impact: 'DEGRADED' }]);
  });

  it('answers what the customer reads and nothing of who wrote it, the drafts or the widgets', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    await draft('Sin publicar', [[login, 'DOWN']]);
    const bulletinId = await incident('No se puede ingresar', [[login, 'DOWN']]);
    const at = clock.now();
    await change(bulletinId, (b) => b.correct(b.toSnapshot().updates[0]!.id, 'Lo revisamos', ctx()));
    clock.advance({ seconds: 60 });
    await post(bulletinId, 'IDENTIFIED', 'Ya sabemos qué es');
    expect(await seenBy(throughProduct(DESK.id))).toEqual([
      {
        id: bulletinId, kind: 'INCIDENT', title: 'No se puede ingresar', stage: 'IDENTIFIED', components: [{ name: 'Ingreso', groupName: null, impact: 'DOWN' }], startedAt: at, schedule: null, publishedAt: at, closedAt: null, affected: false,
        updates: [
          { id: expect.any(String) as string, stage: 'IDENTIFIED', text: 'Ya sabemos qué es', at: clock.now(), edited: false },
          { id: expect.any(String) as string, stage: 'INVESTIGATING', text: 'Lo revisamos', at, edited: true },
        ],
      },
    ]);
  });

  it('keeps a resolved one for 24 hours, after the open ones', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const old = await incident('Abierto', [[login, 'DOWN']]);
    const solved = await incident('Resuelto', [[login, 'DOWN']]);
    await post(solved, 'RESOLVED', 'Listo');
    const customer = throughProduct(DESK.id);
    expect(await titles(customer)).toEqual(['Abierto', 'Resuelto']);
    clock.advance({ seconds: 24 * HOURS });
    expect(await titles(customer)).toEqual(['Abierto', 'Resuelto']);
    clock.advance({ seconds: 1 });
    expect((await seenBy(customer)).map((b) => b.id)).toEqual([old]);
  });

  it('tells a maintenance with its hours, and never since when it is seen', async () => {
    const upload = component('iBuilder', 'Documentos', { kind: 'ALL' });
    const bulletinId = await maintenance('Mantención de documentos', upload, { starts: 48, from: -1 });
    const at = clock.now();
    expect(await seenBy(throughProduct(DESK.id))).toEqual([
      {
        id: bulletinId, kind: 'MAINTENANCE', title: 'Mantención de documentos', stage: 'SCHEDULED', components: [{ name: 'Documentos', groupName: null, impact: null }], startedAt: null,
        schedule: { startsAt: inHours(48), endsAt: inHours(49) }, publishedAt: at, closedAt: null, affected: false,
        updates: [{ id: expect.any(String) as string, stage: 'SCHEDULED', text: 'Mantención de documentos: ampliamos', at, edited: false }],
      },
    ]);
  });

  it('puts every incident before the maintenances, and of these the one that starts first', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const customer = throughProduct(DESK.id);
    await post(await maintenance('Terminada', login, { starts: 1 }), 'FINISHED', 'Listo');
    await maintenance('Primera', login, { starts: 24 });
    await post(await incident('Resuelto', [[login, 'DOWN']]), 'RESOLVED', 'Listo');
    await incident('Abierto', [[login, 'DOWN']]);
    await maintenance('Segunda', login, { starts: 48 });
    await maintenance('Antes que todas', login, { starts: 12 });
    expect(await titles(customer)).toEqual(['Abierto', 'Resuelto', 'Antes que todas', 'Primera', 'Segunda', 'Terminada']);
    clock.advance({ seconds: 24 * HOURS + 1 });
    expect(await titles(customer)).toEqual(['Abierto', 'Antes que todas', 'Primera', 'Segunda']);
  });

  it('keeps a maintenance to itself until its day, and for good when it is called off before', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const customer = throughProduct(DESK.id);
    await maintenance('Desde mañana', login, { starts: 72, from: 24 });
    const off = await maintenance('No se hará', login, { starts: 72, from: 24 });
    await post(off, 'FINISHED', 'La cancelamos');
    const early = await maintenance('Se adelantó', login, { starts: 72, from: 24 });
    expect(await titles(customer)).toEqual([]);
    await post(early, 'IN_PROGRESS', 'Empezamos hoy');
    expect(await titles(customer)).toEqual(['Se adelantó']);
    clock.advance({ seconds: 24 * HOURS });
    expect(await titles(customer)).toEqual(['Se adelantó', 'Desde mañana']);
  });

  it('asks a maintenance the same as an incident: the widget and the company', async () => {
    const [build, agile] = [component('iBuilder', 'Documentos', only(IBUILDER)), component('Agilice', 'Documentos', only(AGILICE))];
    await maintenance('De iBuilder', build, { starts: 24 });
    await maintenance('De Agilice', agile, { starts: 24 });
    await maintenance('De iBuilder, Norte', build, { starts: 12, audience: forOnly(NORTH) });
    expect([await titles(throughGroup(IBUILDER.id)), await titles(throughProduct(AGILICE.id))]).toEqual([['De iBuilder'], ['De Agilice']]);
    belongsTo(NORTH);
    expect([await titles(throughGroup(IBUILDER.id)), await titles(throughProduct(AGILICE.id))]).toEqual([['De iBuilder, Norte', 'De iBuilder'], ['De Agilice']]);
  });

  it('shows once, as resolved, what is resolved between its two readings', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const bulletinId = await incident('Falla', [[login, 'DOWN']]);
    await seenBy(throughProduct(DESK.id)); // keeps the catalog
    const racing = { openInFull: async () => { const open = await store.openInFull(); await post(bulletinId, 'RESOLVED', 'Listo'); return open; }, closedSince: (since: Date) => store.closedSince(since) };
    const seen = await new ListCustomerBulletins({ reader: racing, catalogs, customers, clock }).execute({ actor: throughProduct(DESK.id) });
    expect(seen.map((b) => b.stage)).toEqual(['RESOLVED']);
  });

  it('goes on showing what was published of a component archived since, where it was seen', async () => {
    const [login, agile] = [component('iBuilder', 'Ingreso', only(IBUILDER)), component('Agilice', 'Ingreso', only(AGILICE))];
    await incident('Falla iBuilder', [[login, 'DOWN']]);
    catalog.deleteComponent(login, true, ctx()).unwrap();
    expect([await titles(throughGroup(IBUILDER.id)), await titles(throughProduct(AGILICE.id))]).toEqual([['Falla iBuilder'], []]);
    expect(catalog.isActive(agile)).toBe(true);
  });

  it('names the group of an archived one beside the components of another system', async () => {
    const [login, agile] = [component('iBuilder', 'Ingreso', { kind: 'ALL' }), component('Agilice', 'Ingreso', { kind: 'ALL' })];
    await incident('Falla común', [[login, 'DOWN'], [agile, 'DOWN']]);
    catalog.deleteComponent(login, true, ctx()).unwrap();
    catalog.deleteGroup(catalog.toSnapshot().groups[0]!.id, ctx()).unwrap();
    expect((await seenBy(throughProduct(DESK.id)))[0]?.components.map((c) => c.groupName)).toEqual(['iBuilder', 'Agilice']);
  });

  it('shows nothing of a component that is not in the catalog, nor without a catalog', async () => {
    await incident('Huérfano', [[id('99'), 'DOWN']]);
    expect(await titles(throughProduct(DESK.id))).toEqual([]);
  });

  it('follows the visibility of the group from one reading to the next', async () => {
    const login = component('iBuilder', 'Ingreso', only(IBUILDER));
    await incident('Falla iBuilder', [[login, 'DOWN']]);
    expect(await titles(throughGroup(IBUILDER.id))).toHaveLength(1);
    const group = catalog.toSnapshot().groups[0]!;
    catalog.updateGroup(group.id, { name: group.name, visibility: only(AGILICE) }, WIDGETS, ctx()).unwrap();
    expect([await titles(throughGroup(IBUILDER.id)), await titles(throughProduct(AGILICE.id))]).toEqual([[], ['Falla iBuilder']]);
  });
});
