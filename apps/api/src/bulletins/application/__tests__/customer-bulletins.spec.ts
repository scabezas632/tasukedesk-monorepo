import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { Audience } from '../../domain/audience.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { ComponentImpact, IncidentStage } from '../../domain/bulletin.js';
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
  let companies: InMemoryBulletinCompanies;
  const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id('f1'), tenantAdmin: true, memberships: [], teamIds: [] };
  const ctx = () => contexts.create({ actor: agent });

  beforeEach(() => {
    store = new InMemoryBulletinStore();
    catalogs = new InMemoryServiceCatalogRepository();
    catalog = ServiceCatalog.open(TEST_TENANT_ID);
    clock = new FakeClock();
    companies = new InMemoryBulletinCompanies([{ id: NORTH, name: 'Norte' }, { id: SOUTH, name: 'Sur' }]);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  const component = (group: string, name: string, visibility: Visibility): string => {
    const known = catalog.toSnapshot().groups.find((g) => g.name === group)?.id;
    const groupId = known ?? catalog.createGroup({ name: group, visibility }, WIDGETS, ctx()).unwrap();
    return catalog.createComponent({ name, groupId }, WIDGETS, ctx()).unwrap();
  };
  const draft = async (title: string, components: Array<[string, ComponentImpact]>, audience: Audience = { kind: 'ALL' }) => {
    const bulletin = Bulletin.draft({ title, components: components.map(([componentId, impact]) => ({ componentId, impact })), audience, startedAt: null, stage: 'INVESTIGATING', text: `${title}: revisando` }, { component: () => true, company: () => true }, ctx()).unwrap();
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
  const post = (bulletinId: string, stage: IncidentStage, text: string) => change(bulletinId, (b) => b.post({ stage, text }, ctx()));
  const seenBy = async (actor: Customer) => {
    if (catalog.hasChanges) {
      await catalogs.save(catalog);
      catalog = (await catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
    }
    return new ListCustomerBulletins({ reader: store, catalogs, companies, clock }).execute({ actor });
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
    // What the token says of a company changes nothing: it is the one Tasuke has, at each reading.
    expect(await titles({ ...customer, companyScope: true })).toEqual(['Para todas']);
    companies.ofContact.set(customer.contactId, SOUTH);
    expect(await titles(customer)).toEqual(['Norte y Sur', 'Para todas']);
    companies.ofContact.set(customer.contactId, NORTH);
    expect(await titles(customer)).toEqual(['Norte y Sur', 'Solo Norte', 'Para todas']);
    const read = JSON.stringify(await seenBy(customer));
    for (const secret of [NORTH, SOUTH, 'audience', 'compan']) expect(read, secret).not.toContain(secret);
  });

  it('asks for the widget too: the company alone shows nothing of another system', async () => {
    await incident('Falla Agilice', [[component('Agilice', 'Ingreso', only(AGILICE)), 'DOWN']], forOnly(NORTH));
    companies.ofContact.set(contact.contactId, NORTH);
    expect([await titles(throughProduct(AGILICE.id)), await titles(throughGroup(IBUILDER.id))]).toEqual([['Falla Agilice'], []]);
  });

  it('keeps what was resolved from the other companies too, and asks for the company only when it decides something', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    await incident('Para todas', [[login, 'DOWN']]);
    expect([await titles(throughProduct(DESK.id)), companies.asked]).toEqual([['Para todas'], []]);
    await post(await incident('Solo Norte', [[login, 'DOWN']], forOnly(NORTH)), 'RESOLVED', 'Listo');
    companies.ofContact.set(contact.contactId, SOUTH);
    expect([await titles(throughProduct(DESK.id)), companies.asked]).toEqual([['Para todas'], [contact.contactId]]);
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
        id: bulletinId, kind: 'INCIDENT', title: 'No se puede ingresar', stage: 'IDENTIFIED', components: [{ name: 'Ingreso', groupName: null, impact: 'DOWN' }], startedAt: at, publishedAt: at, closedAt: null,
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

  it('shows once, as resolved, what is resolved between its two readings', async () => {
    const login = component('iBuilder', 'Ingreso', { kind: 'ALL' });
    const bulletinId = await incident('Falla', [[login, 'DOWN']]);
    await seenBy(throughProduct(DESK.id)); // keeps the catalog
    const racing = { openInFull: async () => { const open = await store.openInFull(); await post(bulletinId, 'RESOLVED', 'Listo'); return open; }, closedSince: (since: Date) => store.closedSince(since) };
    const seen = await new ListCustomerBulletins({ reader: racing, catalogs, companies, clock }).execute({ actor: throughProduct(DESK.id) });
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
