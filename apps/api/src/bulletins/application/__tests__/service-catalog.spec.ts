import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryStatusPagesRepository } from '../../../../test/in-memory/in-memory-status-pages.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetDirectory } from '../../../../test/in-memory/in-memory-widget-directory.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ServiceCatalogNotAllowedError } from '../../domain/service-catalog.errors.js';
import { StatusPages } from '../../domain/status-pages.js';
import { ForgetWidget } from '../forget-widget.js';
import { GetServiceCatalog } from '../get-service-catalog.js';
import {
  CreateComponentGroup,
  CreateServiceComponent,
  DeleteComponentGroup,
  DeleteServiceComponent,
  ReorderComponentGroups,
  ReorderServiceComponents,
  UpdateComponentGroup,
  UpdateServiceComponent,
} from '../service-catalog-administration.js';
import type { ServiceCatalogDeps } from '../service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../service-catalog.policy.js';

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
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

describe('the components of an organization (ADR-0173 §3, §9)', () => {
  let catalogs: InMemoryServiceCatalogRepository;
  let widgets: InMemoryWidgetDirectory;
  let statusPages: InMemoryStatusPagesRepository;
  const store = new InMemoryBulletinStore();
  let deps: ServiceCatalogDeps;

  beforeEach(() => {
    catalogs = new InMemoryServiceCatalogRepository();
    statusPages = new InMemoryStatusPagesRepository();
    widgets = new InMemoryWidgetDirectory([{ kind: 'PRODUCT', id: PRODUCT, name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'] }]);
    deps = { catalogs, bulletins: store, widgets, policy: new ServiceCatalogPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()) };
  });

  const read = (actor: ActorRef) => new GetServiceCatalog({ ...deps, reader: store, pages: statusPages }).execute({ actor });
  /** Every write, each on ids that do not exist: the policy answers before any lookup. */
  const writes = (actor: ActorRef) => [
    new CreateComponentGroup(deps).execute({ actor, name: 'x' }),
    new UpdateComponentGroup(deps).execute({ actor, groupId: PRODUCT, name: 'x', visibility: { kind: 'ALL' } }),
    new DeleteComponentGroup(deps).execute({ actor, groupId: PRODUCT }),
    new ReorderComponentGroups(deps).execute({ actor, groupIds: [] }),
    new CreateServiceComponent(deps).execute({ actor, name: 'x', groupId: null }),
    new UpdateServiceComponent(deps).execute({ actor, componentId: PRODUCT, name: 'x', groupId: null }),
    new DeleteServiceComponent(deps).execute({ actor, componentId: PRODUCT }),
    new ReorderServiceComponents(deps).execute({ actor, groupId: null, componentIds: [] }),
  ];

  it.each([['the administrator of the organization', admin], ['a Lector of a product', viewer], ['a product administrator', productAdmin], ['a Publicador', publisher]])('lets %s read', async (_, actor) => {
    expect((await read(actor)).isOk()).toBe(true);
  });

  it.each([['an agent with only Dojo roles', dojoOnly], ['an agent without a role', agent()], ['a customer', contact], ['an API key', service], ['the system', system]])('does not let %s read', async (_, actor) => {
    expect((await read(actor)).unwrapErr()).toBeInstanceOf(ServiceCatalogNotAllowedError);
  });

  it.each([['a Lector', viewer], ['a product administrator', productAdmin], ['a Publicador', publisher], ['an agent with only Dojo roles', dojoOnly], ['a customer', contact], ['an API key', service]])('lets %s write nothing', async (_, actor) => {
    for (const result of await Promise.all(writes(actor))) expect(result.unwrapErr()).toBeInstanceOf(ServiceCatalogNotAllowedError);
    expect([catalogs.outbox, (await catalogs.findByTenant(TEST_TENANT_ID)).isNone()]).toEqual([[], true]);
  });

  it('builds the catalog and reads it in order, with the widgets of the organization', async () => {
    const { groupId } = (await new CreateComponentGroup(deps).execute({ actor: admin, name: 'iBuilder' })).unwrap();
    const create = new CreateServiceComponent(deps);
    const inside = (await create.execute({ actor: admin, name: 'Ingreso', description: 'Entrar', groupId: groupId.toUpperCase() })).unwrap().componentId;
    const alone = (await create.execute({ actor: admin, name: 'Asistencia' })).unwrap().componentId;
    expect((await read(publisher)).unwrap()).toEqual({
      groups: [{ id: groupId, name: 'iBuilder', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: PRODUCT }] }, state: 'OPERATIONAL', onStatusPage: false, components: [{ id: inside, name: 'Ingreso', description: 'Entrar', state: 'OPERATIONAL' }] }],
      components: [{ id: alone, name: 'Asistencia', state: 'OPERATIONAL', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: PRODUCT }] } }],
      widgets: [{ kind: 'PRODUCT', id: PRODUCT, name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'] }],
      ungroupedOnStatusPage: false,
    });
  });

  // §8: a component of a group whose page is on is public as soon as it is there, so whoever adds the first one has to know too.
  it('says which groups have their public page on, and whether the general one shows what has no group', async () => {
    const add = async (name: string) => (await new CreateComponentGroup(deps).execute({ actor: admin, name })).unwrap().groupId;
    const [first, second] = [await add('iBuilder'), await add('Agilice')];
    const said = async () => {
      const { groups, ungroupedOnStatusPage } = (await read(viewer)).unwrap();
      return [groups.map((group) => group.onStatusPage), ungroupedOnStatusPage];
    };
    const ctx = deps.contexts.create({ actor: admin });
    const change = async (work: (pages: StatusPages) => unknown) => {
      const pages = (await statusPages.findByTenant(TEST_TENANT_ID)).unwrapOr(StatusPages.open(TEST_TENANT_ID));
      work(pages);
      (await statusPages.save(pages)).unwrap();
    };
    expect(await said()).toEqual([[false, false], false]);
    await change((pages) => pages.turnOn({ groupId: second, name: 'Agilice' }, [], ctx));
    await change((pages) => pages.configure({ showsUngrouped: true }, ctx).unwrap());
    expect(await said()).toEqual([[false, true], false]); // the general one, which is where they show, is off
    await change((pages) => pages.turnOn({ groupId: null, name: 'general' }, [], ctx));
    expect(await said()).toEqual([[false, true], true]);
    await change((pages) => pages.configure({ showsUngrouped: false }, ctx).unwrap());
    await change((pages) => pages.turnOn({ groupId: first, name: 'iBuilder' }, [], ctx));
    expect(await said()).toEqual([[true, true], false]);
  });

  it('writes nothing for a change that changes nothing', async () => {
    const { groupId } = (await new CreateComponentGroup(deps).execute({ actor: admin, name: 'iBuilder' })).unwrap();
    const version = async () => (await catalogs.findByTenant(TEST_TENANT_ID)).unwrap().version;
    const before = await version();
    (await new UpdateComponentGroup(deps).execute({ actor: admin, groupId, name: 'iBuilder', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: PRODUCT }] } })).unwrap();
    (await new ReorderComponentGroups(deps).execute({ actor: admin, groupIds: [groupId] })).unwrap();
    expect(await version()).toBe(before);
  });

  it('keeps another organization’s catalog apart', async () => {
    await new CreateComponentGroup(deps).execute({ actor: admin, name: 'iBuilder' });
    const other = agent({ tenantAdmin: true, tenantId: OTHER_TENANT_ID });
    await inTenant(OTHER_TENANT_ID, async () => expect((await read(other)).unwrap().groups).toEqual([]));
  });

  it('takes a widget that is gone out of every visibility, once, recording it as the system', async () => {
    const { groupId } = (await new CreateComponentGroup(deps).execute({ actor: admin, name: 'iBuilder' })).unwrap();
    catalogs.outbox.length = 0;
    const forget = new ForgetWidget(deps);
    const command = { tenantId: TEST_TENANT_ID, widget: { kind: 'PRODUCT', id: PRODUCT }, reason: 'product-deletion' } as const;
    (await forget.execute(command)).unwrap();
    (await forget.execute(command)).unwrap();
    expect(catalogs.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([['bulletins.visibility-changed', { componentGroupId: groupId, visibility: 'SOME', widgetIds: [] }, { type: 'SYSTEM', id: 'product-deletion' }]]);
  });

  it('forgets nothing for an organization that has no component', async () => {
    (await new ForgetWidget(deps).execute({ tenantId: TEST_TENANT_ID, widget: { kind: 'PRODUCT', id: PRODUCT }, reason: 'product-deletion' })).unwrap();
    expect((await catalogs.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
  });
});
