import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryBulletinCustomers } from '../../../../test/in-memory/in-memory-bulletin-customers.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryBulletinTickets } from '../../../../test/in-memory/in-memory-bulletin-tickets.js';
import { InMemoryMonitoredServiceStore } from '../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryStatusPagesRepository } from '../../../../test/in-memory/in-memory-status-pages.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetDirectory } from '../../../../test/in-memory/in-memory-widget-directory.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { BulletinClosedError, BulletinDiscardedError, BulletinDraftLimitReachedError, BulletinIncompleteError, BulletinNotAllowedError, BulletinNotFoundError, BulletinPublishedError, InvalidBulletinDataError } from '../../domain/bulletin.errors.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { IncidentDescription, IncidentDraftInput, MaintenanceDraftInput } from '../../domain/bulletin.js';
import { withFiring, withRecovery } from '../../domain/incident-alerts.js';
import { MonitoredService } from '../../domain/monitored-service.js';
import { firstFired } from '../../domain/monitoring-alert.js';
import type { MonitoringAlert } from '../../domain/monitoring-alert.js';
import { ServiceComponentNotFoundError } from '../../domain/service-catalog.errors.js';
import { StatusPages } from '../../domain/status-pages.js';
import { ChangeBulletinDraft, ChangeBulletin, CorrectBulletinUpdate, CreateBulletinDraft, DiscardBulletinDraft, PostBulletinUpdate, PublishBulletin } from '../bulletin-writing.js';
import type { BulletinWritingDeps } from '../bulletin-writing.js';
import { GetBulletin, ListBulletinCompanies, ListBulletins, ListPastBulletins } from '../bulletin-reading.js';
import type { BulletinReadingDeps } from '../bulletin-reading.js';
import { BulletinPolicy } from '../bulletin.policy.js';
import { GetServiceCatalog } from '../get-service-catalog.js';
import { JoinDrafts } from '../joined-drafts.js';
import type { JoinDraftsDeps } from '../joined-drafts.js';
import { DISCARD_RECOVERED_DRAFT_TASK } from '../recovered-drafts.js';
import { CreateComponentGroup, CreateServiceComponent, DeleteComponentGroup, DeleteServiceComponent } from '../service-catalog-administration.js';
import type { ServiceCatalogDeps } from '../service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../service-catalog.policy.js';
import { IgnoreSuggestedComponent } from '../suggested-components.js';

const DESK = '00000000-0000-7000-8000-0000000000aa';
const OTHER_SYSTEM = '00000000-0000-7000-8000-0000000000ab';
const THIRD_SYSTEM = '00000000-0000-7000-8000-0000000000ac';
const AUTHOR = '019a0000-0000-7000-8000-0000000000f1';
const NOTHING = '019a0000-0000-7000-8000-0000000000ff';
const NORTH = { id: '019a0000-0000-7000-8000-0000000000e1', name: 'Constructora Norte' };
const SOUTH = { id: '019a0000-0000-7000-8000-0000000000e2', name: 'Constructora Sur' };
const NEW_RELIC = { id: '019a0000-0000-7000-8000-0000000000a1', name: 'New Relic' };
const GRAFANA = { id: '019a0000-0000-7000-8000-0000000000a2', name: 'Grafana de datos' };
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AUTHOR, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const admin = agent({ tenantAdmin: true });
const publisher = agent({ bulletinPublisher: true });
const inDesk = (role: 'VIEWER' | 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN') => agent({ memberships: [{ productId: DESK, role }] });
const dojoOnly = agent({ knowledgeMemberships: [{ productId: DESK, role: 'EDITOR' }] });
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: DESK, productId: DESK, companyScope: false };
/** What says how bad each component is: it is good for a draft and for what is told. */
type Written = IncidentDraftInput & IncidentDescription;
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: DESK, apiKeyId: DESK, scopes: ['tickets:read'] };

describe('the bulletins of an organization (ADR-0173 §2, §3, §9)', () => {
  let store: InMemoryBulletinStore;
  let clock: FakeClock;
  let tickets: InMemoryBulletinTickets;
  let alerts: InMemoryMonitoringAlertStore;
  let services: InMemoryMonitoredServiceStore;
  let statusPages: InMemoryStatusPagesRepository;
  let deps: BulletinWritingDeps & BulletinReadingDeps & JoinDraftsDeps;
  let scheduler: InMemoryScheduler;
  let catalogDeps: ServiceCatalogDeps & { readonly reader: InMemoryBulletinStore; readonly pages: InMemoryStatusPagesRepository };
  let group: string;
  let login: string;
  let upload: string;

  beforeEach(async () => {
    store = new InMemoryBulletinStore();
    clock = new FakeClock();
    tickets = new InMemoryBulletinTickets();
    [alerts, services, scheduler] = [new InMemoryMonitoringAlertStore(), new InMemoryMonitoredServiceStore(), new InMemoryScheduler(new FakeIdGenerator())];
    statusPages = new InMemoryStatusPagesRepository();
    const shared = {
      bulletins: store,
      reader: store,
      catalogs: new InMemoryServiceCatalogRepository(),
      pages: statusPages,
      widgets: new InMemoryWidgetDirectory([
        { kind: 'PRODUCT', id: DESK, name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'] },
        { kind: 'PRODUCT', id: OTHER_SYSTEM, name: 'Agilice', products: ['Agilice'] },
      ]),
      agents: { displayNamesOf: (ids: readonly string[]) => Promise.resolve(new Map(ids.filter((id) => id === AUTHOR).map((id) => [id, 'Ada']))) },
      companies: new InMemoryBulletinCompanies([NORTH, SOUTH]),
      customers: new InMemoryBulletinCustomers(),
      tickets,
      products: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map([[DESK, 'Mesa de Ayuda'], [OTHER_SYSTEM, 'Agilice'], [THIRD_SYSTEM, 'Tecnología']].filter(([id]) => ids.includes(id as string)) as [string, string][])) },
      helpDesk: { productsOf: () => Promise.resolve([DESK]) },
      alerted: store,
      alerts,
      services,
      connections: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map([NEW_RELIC, GRAFANA].filter(({ id }) => ids.includes(id)).map(({ id, name }) => [id, name]))) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      scheduler,
    };
    deps = { ...shared, policy: new BulletinPolicy() };
    catalogDeps = { ...shared, policy: new ServiceCatalogPolicy() };
    ({ groupId: group } = (await new CreateComponentGroup(catalogDeps).execute({ actor: admin, name: 'iBuilder', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: DESK }] } })).unwrap());
    const add = async (name: string) => (await new CreateServiceComponent(catalogDeps).execute({ actor: admin, name, groupId: group })).unwrap().componentId;
    [login, upload] = [await add('Ingreso'), await add('Documentos')];
  });

  const draft = (over: Partial<Written> = {}): Written => ({ kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId: login, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.', ...over });
  const inHours = (hours: number): Date => new Date(clock.now().getTime() + hours * 3_600_000);
  const maintenance = (over: Partial<MaintenanceDraftInput> = {}): MaintenanceDraftInput => ({
    kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: upload }], audience: { kind: 'ALL' }, schedule: { startsAt: inHours(48), endsAt: inHours(50), visibleFrom: null }, text: 'Vamos a ampliar el espacio.', ...over,
  });
  const createFrom = async (from: IncidentDraftInput | MaintenanceDraftInput, actor = publisher) => (await new CreateBulletinDraft(deps).execute({ actor, draft: from })).unwrap().bulletinId;
  const create = (over: Partial<Written> = {}, actor = publisher) => createFrom(draft(over), actor);
  const publishFrom = async (from: IncidentDraftInput | MaintenanceDraftInput) => {
    const bulletinId = await createFrom(from);
    (await new PublishBulletin(deps).execute({ actor: publisher, bulletinId, version: 1 })).unwrap();
    return bulletinId;
  };
  const publish = (over: Partial<Written> = {}) => publishFrom(draft(over));
  const resolve = (bulletinId: string, version = 2) => new PostBulletinUpdate(deps).execute({ actor: publisher, bulletinId, version, update: { stage: 'RESOLVED', text: 'Listo' } });
  const get = async (bulletinId: string) => (await new GetBulletin(deps).execute({ actor: publisher, bulletinId })).unwrap();
  const catalog = async () => (await new GetServiceCatalog(catalogDeps).execute({ actor: admin })).unwrap();

  /** What each may do, on ids that do not exist: the policy answers before any lookup. */
  const verdicts = async (actor: ActorRef) => {
    const target = { actor, bulletinId: NOTHING, version: 1 };
    const allowed = async (answers: Array<Promise<{ isErr(): boolean; unwrapErr(): unknown }>>) =>
      (await Promise.all(answers)).map((answer) => !(answer.isErr() && answer.unwrapErr() instanceof BulletinNotAllowedError));
    return {
      read: await allowed([new ListBulletins(deps).execute({ actor }), new ListPastBulletins(deps).execute({ actor, state: 'CLOSED' }), new ListPastBulletins(deps).execute({ actor, state: 'DISCARDED' }), new GetBulletin(deps).execute(target)]),
      draft: await allowed([new ListBulletinCompanies(deps).execute({ actor }), new CreateBulletinDraft(deps).execute({ actor, draft: draft() }), new ChangeBulletinDraft(deps).execute({ ...target, draft: draft() }), new DiscardBulletinDraft(deps).execute(target), new IgnoreSuggestedComponent(deps).execute({ ...target, componentId: NOTHING }), new JoinDrafts(deps).execute({ ...target, drafts: [{ id: DESK, version: 1 }] })]),
      publish: await allowed([
        new PublishBulletin(deps).execute(target),
        new PostBulletinUpdate(deps).execute({ ...target, update: { stage: 'IDENTIFIED', text: 'x' } }),
        new CorrectBulletinUpdate(deps).execute({ ...target, updateId: NOTHING, text: 'x' }),
        new ChangeBulletin(deps).execute({ ...target, description: draft() }),
      ]),
    };
  };

  it.each([
    ['administrator', admin, [true, true, true]],
    ['Publicador alone', publisher, [true, true, true]],
    ['product administrator', inDesk('PRODUCT_ADMIN'), [true, true, false]],
    ['supervisor', inDesk('SUPERVISOR'), [true, true, false]],
    ['agent', inDesk('AGENT'), [true, true, false]],
    ['Lector', inDesk('VIEWER'), [true, false, false]],
    ['Dojo only', dojoOnly, [false, false, false]],
    ['nobody', agent(), [false, false, false]],
    ['customer', contact, [false, false, false]],
    ['API key', service, [false, false, false]],
  ] as const)('lets a %s do its part only', async (_, actor, [read, write, tell]) => {
    expect(await verdicts(actor)).toEqual({ read: Array(4).fill(read), draft: Array(6).fill(write), publish: Array(4).fill(tell) });
  });

  it('takes a draft from an agent to the customers by the hand of a Publicador', async () => {
    const id = await create({ components: [] }, inDesk('AGENT'));
    expect((await new ChangeBulletinDraft(deps).execute({ actor: inDesk('AGENT'), bulletinId: id.toUpperCase(), version: 1, draft: draft({ components: [{ componentId: login.toUpperCase(), impact: 'DOWN' }] }) })).unwrap()).toEqual({ version: 2 });
    expect((await new PublishBulletin(deps).execute({ actor: publisher, bulletinId: id, version: 2 })).unwrap()).toEqual({ version: 3 });
    expect((await resolve(id, 3)).unwrap()).toEqual({ version: 4 });
    expect(store.outbox.map((event) => event.type)).toEqual(['bulletins.bulletin-published', 'bulletins.bulletin-updated', 'bulletins.bulletin-closed']);
  });

  it('refuses to change what somebody changed since it was read, telling the customers nothing twice', async () => {
    const id = await publish();
    const update = { stage: 'IDENTIFIED', text: 'Ya sabemos qué es.' } as const;
    const post = () => new PostBulletinUpdate(deps).execute({ actor: publisher, bulletinId: id, version: 2, update });
    expect((await post()).isOk()).toBe(true);
    expect((await post()).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await get(id)).updates).toHaveLength(2);
  });

  it('discards a draft, never what was published, and finds nothing of another organization', async () => {
    const discard = (bulletinId: string, version: number) => new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId, version });
    const [gone, kept] = [await create(), await publish()];
    expect((await discard(gone, 1)).unwrap()).toEqual({ version: 2 });
    expect([(await discard(gone, 1)).unwrapErr(), (await discard(gone, 2)).unwrapErr()]).toEqual([expect.any(ConcurrencyError), expect.any(BulletinDiscardedError)]);
    expect((await discard(kept, 2)).unwrapErr()).toBeInstanceOf(BulletinPublishedError);
    expect((await discard('not-an-id', 1)).unwrapErr()).toBeInstanceOf(BulletinNotFoundError);
    await inTenant(OTHER_TENANT_ID, async () => {
      const other = agent({ tenantId: OTHER_TENANT_ID, tenantAdmin: true });
      expect((await new GetBulletin(deps).execute({ actor: other, bulletinId: kept })).unwrapErr()).toBeInstanceOf(BulletinNotFoundError);
    });
  });

  it('keeps in the history what was discarded, with who did it and when, and counts it apart from the closed', async () => {
    const [gone, closed] = [await create(), await publish()];
    (await resolve(closed)).unwrap();
    clock.advance({ seconds: 60 });
    (await new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId: gone, version: 1 })).unwrap();
    const discarded = { at: clock.now(), by: { agentId: AUTHOR, displayName: 'Ada' }, into: null };
    expect((await new ListBulletins(deps).execute({ actor: publisher })).unwrap()).toMatchObject({ open: [], drafts: [], closedCount: 1, discardedCount: 1 });
    const page = async (state: 'CLOSED' | 'DISCARDED') => (await new ListPastBulletins(deps).execute({ actor: publisher, state })).unwrap().items.map((row) => [row.id, row.discarded]);
    expect([await page('CLOSED'), await page('DISCARDED')]).toEqual([[[closed, null]], [[gone, discarded]]]);
    expect(await get(gone)).toMatchObject({ title: 'No se puede ingresar', draftText: 'Estamos revisando.', publishedAt: null, discarded });
  });

  it('shows the draft of an alert without an author, and lets a person finish it in several goes', async () => {
    const ctx = deps.contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: NOTHING } });
    const prepared = Bulletin.prepare({ componentIds: [login, upload], nameOf: (id) => (id === login ? 'Ingreso' : 'Documentos'), startedAt: clock.now() }, ctx);
    (await store.save(prepared)).unwrap();
    const { id } = prepared;
    expect(await get(id)).toMatchObject({ createdBy: null, untouched: true, title: 'Problemas en Ingreso y Documentos', components: [{ id: login, impact: null }, { id: upload, impact: null }], discarded: null });
    expect((await new ListBulletins(deps).execute({ actor: publisher })).unwrap().drafts).toMatchObject([{ id, createdBy: null, untouched: true }]);
    const save = (version: number, over: Partial<IncidentDraftInput>) => new ChangeBulletinDraft(deps).execute({ actor: publisher, bulletinId: id, version, draft: { ...draft(), ...over } });
    (await save(1, { title: '', components: [{ componentId: login, impact: 'DOWN' }, { componentId: upload, impact: null }] })).unwrap();
    const told = (version: number) => new PublishBulletin(deps).execute({ actor: publisher, bulletinId: id, version });
    expect((await told(2)).unwrapErr()).toEqual(new BulletinIncompleteError(['title', 'impact']));
    (await save(2, {})).unwrap();
    expect([(await told(3)).unwrap(), await get(id)]).toMatchObject([{ version: 4 }, { createdBy: null, untouched: false }]);
  });

  // ADR-0173 §6, §9: what the monitoring said of an incident, for whoever may read it.
  describe('its alerts', () => {
    const ctx = () => deps.contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: NEW_RELIC.id } });
    const prepared = async (...componentIds: string[]): Promise<string> => {
      const bulletin = Bulletin.prepare({ componentIds, nameOf: () => 'Ingreso', startedAt: clock.now() }, ctx());
      (await store.save(bulletin)).unwrap();
      return bulletin.id;
    };
    const fires = async (bulletinId: string, names: readonly string[], { from = NEW_RELIC, identifier = 'issue-1' } = {}): Promise<MonitoringAlert> => {
      const firing = { connectionId: from.id, alert: { hash: identifier, shown: identifier }, services: names, at: clock.now() };
      const { alerts: known } = (await store.findAlerted(bulletinId)).unwrap();
      await store.keepAlerts(bulletinId, withFiring(known, firing, 'NEW'));
      const alert = firstFired(firing, bulletinId, ctx());
      await alerts.keep(alert);
      return alert;
    };
    const recovers = async (alert: MonitoringAlert): Promise<void> => {
      const { alerts: known } = (await store.findAlerted(alert.bulletinId)).unwrap();
      await store.keepAlerts(alert.bulletinId, withRecovery(known!, clock.now()));
      await alerts.keep({ ...alert, recoveredAt: clock.now() });
    };
    const lists = async () => (await new ListBulletins(deps).execute({ actor: inDesk('VIEWER') })).unwrap();
    const few = (...names: string[]) => ({ names, more: 0 });

    it('says in the lists which connections told of it, of which services, how many are active and since when', async () => {
      const [id, firstFiredAt] = [await prepared(login), clock.now()];
      await fires(id, ['auth-api']);
      clock.advance({ minutes: 4 });
      const second = await fires(id, ['auth-api', 'onsite-api'], { from: GRAFANA, identifier: 'group-1' });
      const summary = { sources: ['New Relic', 'Grafana de datos'], services: few('auth-api', 'onsite-api'), total: 2, active: 2, firstFiredAt, recoveredAt: null, discardsAt: null };
      expect((await lists()).drafts).toMatchObject([{ id, alerts: summary }]);
      await recovers(second);
      expect((await lists()).drafts).toMatchObject([{ id, alerts: { ...summary, active: 1 } }]); // one is active: it has not recovered
    });

    it('says since when all of them recovered, and when a draft that nobody wrote is discarded by itself', async () => {
      const [ofAnAlert, mine, open] = [await prepared(login), await create({ components: [] }), await publish()];
      for (const id of [ofAnAlert, mine, open]) await recovers(await fires(id, ['auth-api']));
      const [recoveredAt, tomorrow] = [clock.now(), inHours(24)];
      const read = async () => [await get(ofAnAlert), await get(mine), await get(open)].map(({ alerts: known }) => [known?.recoveredAt, known?.discardsAt]);
      expect(await read()).toEqual([[recoveredAt, tomorrow], [recoveredAt, null], [recoveredAt, null]]);
      (await new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId: ofAnAlert, version: 1 })).unwrap();
      expect((await read())[0]).toEqual([recoveredAt, null]);
      const { items } = (await new ListPastBulletins(deps).execute({ actor: publisher, state: 'DISCARDED' })).unwrap();
      expect(items).toMatchObject([{ id: ofAnAlert, alerts: { sources: ['New Relic'], services: few('auth-api'), total: 1, active: 0 } }]);
    });

    it('names four services at most in the lists, and all of them in its page, each with what it affects and since when', async () => {
      const [id, before] = [await prepared(login), clock.now()];
      const { componentId: old } = (await new CreateServiceComponent(catalogDeps).execute({ actor: admin, name: 'Antiguo', groupId: group })).unwrap();
      await create({ components: [{ componentId: old, impact: 'DOWN' }] });
      (await new DeleteServiceComponent(catalogDeps).execute({ actor: admin, componentId: old })).unwrap(); // a draft names it: it is archived
      const known = MonitoredService.add({ name: 'Auth-API', componentIds: [login, old] }, () => true, ctx()).unwrap();
      (await services.save(known)).unwrap();
      await fires(id, ['auth-api']);
      clock.advance({ minutes: 1 });
      await fires(id, ['b', 'c', 'd', 'e'], { identifier: 'issue-2' });
      expect((await lists()).drafts.find((row) => row.id === id)?.alerts?.services).toEqual({ names: ['auth-api', 'b', 'c'], more: 2 });
      expect((await get(id)).alerts?.services).toEqual([
        { id: known.id, name: 'auth-api', componentIds: [login], since: before },
        ...['b', 'c', 'd', 'e'].map((name) => ({ id: null, name, componentIds: [], since: clock.now() })),
      ]);
    });

    describe('bring other components', () => {
      const affects = async (name: string, ...componentIds: string[]): Promise<void> => void (await services.save(MonitoredService.add({ name, componentIds }, () => true, ctx()).unwrap())).unwrap();
      const suggested = async (id: string) => (await get(id)).alerts?.suggestions.map(({ componentId }) => componentId);
      const ignore = (bulletinId: string, componentId: string, actor = publisher) => new IgnoreSuggestedComponent(deps).execute({ actor, bulletinId, componentId });
      const say = async (id: string, components: IncidentDescription['components']) => {
        const { version, publishedAt } = await get(id);
        const command = { actor: publisher, bulletinId: id, version };
        (publishedAt === null ? await new ChangeBulletinDraft(deps).execute({ ...command, draft: draft({ components }) }) : await new ChangeBulletin(deps).execute({ ...command, description: draft({ components }) })).unwrap();
      };
      const both = (): IncidentDescription['components'] => [{ componentId: login, impact: 'DOWN' }, { componentId: upload, impact: 'DEGRADED' }];

      beforeEach(async () => {
        await affects('auth-api', login);
        await affects('docs-api', upload);
      });

      it('which are suggested while one of the alerts that bring them is active, since the first of those', async () => {
        const [id, since] = [await publish(), clock.now()];
        const first = await fires(id, ['auth-api', 'Docs-API']);
        clock.advance({ minutes: 5 });
        await affects('files-api', upload);
        const second = await fires(id, ['files-api', 'docs-api'], { identifier: 'issue-2' });
        expect((await get(id)).alerts?.suggestions).toEqual([{ componentId: upload, services: few('Docs-API', 'files-api'), since }]);
        await recovers(first);
        expect((await get(id)).alerts?.suggestions).toEqual([{ componentId: upload, services: few('docs-api', 'files-api'), since: clock.now() }]);
        await recovers(second);
        expect(await suggested(id)).toEqual([]);
      });

      it('which are not suggested once it names them, once they are archived, nor when it is over', async () => {
        const { componentId: old } = (await new CreateServiceComponent(catalogDeps).execute({ actor: admin, name: 'Antiguo', groupId: group })).unwrap();
        await create({ components: [{ componentId: old, impact: 'DOWN' }] });
        await affects('old-api', old);
        const [named, over, discarded] = [await publish({ components: both() }), await publish(), await create()];
        for (const id of [named, over, discarded]) await fires(id, ['docs-api', 'old-api']);
        expect([await suggested(named), await suggested(over), await suggested(discarded)]).toEqual([[old], [upload, old], [upload, old]]);
        (await new DeleteServiceComponent(catalogDeps).execute({ actor: admin, componentId: old })).unwrap(); // it is archived
        expect([await suggested(named), await suggested(over)]).toEqual([[], [upload]]);
        (await resolve(over)).unwrap();
        (await new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId: discarded, version: 1 })).unwrap();
        expect([await suggested(over), await suggested(discarded)]).toEqual([[], []]);
      });

      it('until somebody says that they are not part of it, which moves no version and is no news', async () => {
        const id = await publish();
        await fires(id, ['docs-api']);
        const [{ version }, told] = [await get(id), store.outbox.length];
        for (let twice = 0; twice < 2; twice += 1) expect((await ignore(id.toUpperCase(), upload.toUpperCase())).isOk()).toBe(true);
        expect([await suggested(id), (await get(id)).version, store.outbox.length]).toEqual([[], version, told]);
        await fires(id, ['docs-api'], { identifier: 'issue-2' });
        expect(await suggested(id)).toEqual([]);
      });

      it('and whoever writes a draft says it of a draft, but only who publishes says it of what the customers see', async () => {
        const [mine, open] = [await create(), await publish()];
        for (const id of [mine, open]) await fires(id, ['docs-api']);
        expect([(await ignore(mine, upload, inDesk('AGENT'))).isOk(), (await ignore(open, upload, inDesk('AGENT'))).unwrapErr()]).toEqual([true, expect.any(BulletinNotAllowedError)]);
        expect([await suggested(mine), await suggested(open)]).toEqual([[], [upload]]);
      });

      it('and nothing is kept of a component that it names or that none of them brings, nor of a bulletin that is over or has none', async () => {
        const [open, over, calm] = [await publish(), await publish(), await publish()];
        for (const id of [open, over]) await fires(id, ['auth-api', 'docs-api']);
        (await resolve(over)).unwrap();
        const { componentId: other } = (await new CreateServiceComponent(catalogDeps).execute({ actor: admin, name: 'Informes', groupId: group })).unwrap();
        const kept = async () => [...(await store.alertsOf([open, over, calm])).values()].map(({ ignored }) => ignored);
        for (const [id, componentId] of [[open, login], [open, other], [over, upload], [calm, upload]] as const) expect((await ignore(id, componentId)).isOk()).toBe(true);
        expect(await kept()).toEqual([[], []]);
      });

      it('and it is said of a bulletin and of a component that exist, one that was archived too', async () => {
        const id = await publish();
        await fires(id, ['docs-api']);
        for (const other of [NOTHING, 'not-an-id']) expect([(await ignore(other, upload)).unwrapErr(), (await ignore(id, other)).unwrapErr()]).toEqual([expect.any(BulletinNotFoundError), expect.any(ServiceComponentNotFoundError)]);
        await create({ components: [{ componentId: upload, impact: 'DOWN' }] });
        (await new DeleteServiceComponent(catalogDeps).execute({ actor: admin, componentId: upload })).unwrap(); // it is archived
        expect((await ignore(id, upload)).isOk()).toBe(true);
      });

      // Whoever takes it out has just said it.
      it.each([['a draft', () => create({ components: both() })], ['a published one', () => publish({ components: both() })]])('and taking one out of %s says the same, while its alert is active', async (_, make) => {
        const id = await make();
        const alert = await fires(id, ['docs-api']);
        await say(id, both().slice(0, 1));
        expect(await suggested(id)).toEqual([]);
        await say(id, both());
        await recovers(alert);
        expect((await store.alertsOf([id])).get(id)?.ignored).toEqual([upload]);
      });

      it('and taking out one that recovered does not: it may fail again', async () => {
        const id = await publish({ components: both() });
        await recovers(await fires(id, ['docs-api']));
        await say(id, both().slice(0, 1));
        await fires(id, ['docs-api'], { identifier: 'issue-2' });
        expect(await suggested(id)).toEqual([upload]);
      });
    });

    // «Varios borradores se pueden juntar a mano en uno, o sumar a un incidente publicado.»
    describe('in one incident, once somebody joins several', () => {
      const join = async (bulletinId: string, ids: readonly string[], actor = publisher) => {
        const drafts = await Promise.all(ids.map(async (id) => ({ id, version: (await get(id)).version })));
        return new JoinDrafts(deps).execute({ actor, bulletinId, drafts });
      };

      it('are of the draft that stays, with their components, and the others are in no list: each says where it went', async () => {
        const [stays, first, second] = [await prepared(login), await prepared(upload), await prepared(login)];
        const firstFiredAt = clock.now();
        await fires(first, ['docs-api'], { from: GRAFANA });
        clock.advance({ minutes: 5 });
        await fires(stays, ['auth-api'], { identifier: 'issue-2' });
        await recovers(await fires(second, ['sessions'], { identifier: 'issue-3' }));
        expect((await join(stays.toUpperCase(), [first, second].map((id) => id.toUpperCase()))).isOk()).toBe(true);
        const board = await lists();
        expect([board.drafts.map(({ id }) => id), board.discardedCount]).toEqual([[stays], 0]);
        expect(await get(stays)).toMatchObject({
          ...{ version: 2, title: 'Problemas en Ingreso y Documentos', components: [{ id: login }, { id: upload }], startedAt: firstFiredAt, untouched: true },
          alerts: { sources: ['New Relic', 'Grafana de datos'], services: ['docs-api', 'auth-api', 'sessions'].map((name) => ({ name })), total: 3, active: 2, firstFiredAt, latest: [{ identifier: 'issue-3' }, { identifier: 'issue-2' }, { identifier: 'issue-1' }] },
        });
        for (const id of [first, second]) expect(await get(id)).toMatchObject({ version: 2, discarded: { at: clock.now(), by: { agentId: AUTHOR }, into: stays }, alerts: null });
        expect(store.outbox).toEqual([]);
      });

      it('are of a published one, which says the same as before and suggests what they bring, though it had been left out', async () => {
        const affects = async (name: string, componentId: string) => (await services.save(MonitoredService.add({ name, componentIds: [componentId] }, () => true, ctx()).unwrap())).unwrap();
        await affects('docs-api', upload);
        const [stays, gone] = [await publish(), await prepared(upload)];
        for (const [id, identifier] of [[stays, 'issue-1'], [gone, 'issue-2']] as const) await fires(id, ['docs-api'], { identifier });
        (await new IgnoreSuggestedComponent(deps).execute({ actor: publisher, bulletinId: stays, componentId: upload })).unwrap();
        const [before, told] = [await get(stays), store.outbox.length];
        (await join(stays, [gone])).unwrap();
        expect([await get(stays), store.outbox.length]).toMatchObject([{ ...before, alerts: { total: 2, active: 2, suggestions: [{ componentId: upload }] } }, told]);
      });

      it.each([
        ['suggest again what the one that stays had left out, while nobody had decided in the one that goes', false],
        ['do not suggest again what both had left out', true],
      ])('%s', async (_, both) => {
        (await services.save(MonitoredService.add({ name: 'docs-api', componentIds: [upload] }, () => true, ctx()).unwrap())).unwrap();
        const [stays, gone] = [await publish(), await create()]; // a person wrote it: its alert only suggests the component
        for (const [id, identifier] of [[stays, 'issue-1'], [gone, 'issue-2']] as const) await fires(id, ['docs-api'], { identifier });
        for (const bulletinId of both ? [stays, gone] : [stays]) (await new IgnoreSuggestedComponent(deps).execute({ actor: publisher, bulletinId, componentId: upload })).unwrap();
        (await join(stays, [gone])).unwrap();
        expect((await get(stays)).alerts?.suggestions.map(({ componentId }) => componentId)).toEqual(both ? [] : [upload]);
      });

      it('leave the draft that stays a day after the last of them all recovered', async () => {
        const [stays, gone] = [await prepared(login), await prepared(upload)];
        await recovers(await fires(stays, ['auth-api']));
        clock.advance({ minutes: 30 });
        await recovers(await fires(gone, ['docs-api'], { identifier: 'issue-2' }));
        const last = clock.now();
        clock.advance({ minutes: 30 });
        (await join(stays, [gone])).unwrap();
        const discardsAt = new Date(last.getTime() + 24 * 3_600_000);
        expect((await get(stays)).alerts).toMatchObject({ recoveredAt: last, discardsAt });
        expect(scheduler.pending().filter(({ type }) => type === DISCARD_RECOVERED_DRAFT_TASK)).toMatchObject([{ payload: { bulletinId: stays }, runAt: discardsAt }]);
      });

      it('or in one without any, as a draft that somebody wrote', async () => {
        const [stays, gone] = [await create({ components: [], startedAt: null }), await create({ title: 'Otro', components: [{ componentId: upload, impact: 'DEGRADED' }] })];
        (await join(stays, [gone])).unwrap();
        expect(await get(stays)).toMatchObject({ version: 2, title: 'No se puede ingresar', components: [{ id: upload, impact: 'DEGRADED' }], alerts: null });
      });

      it('by the hand of whoever writes drafts, and of who publishes when the customers see the one that stays', async () => {
        const [stays, open, one, other] = [await create(), await publish(), await prepared(login), await prepared(upload)];
        expect([(await join(stays, [one], inDesk('AGENT'))).isOk(), (await join(open, [other], inDesk('AGENT'))).unwrapErr()]).toEqual([true, expect.any(BulletinNotAllowedError)]);
        expect((await get(other)).discarded).toBeNull();
      });

      it('or in none, and nothing changes, when one of them cannot go or the other cannot take them', async () => {
        const [stays, gone, open, closed, discarded, works] = [await create(), await prepared(login), await publish(), await publish(), await create(), await createFrom(maintenance())];
        (await resolve(closed)).unwrap();
        (await new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId: discarded, version: 1 })).unwrap();
        await fires(gone, ['auth-api']);
        const state = async () => Promise.all([stays, gone, open, closed, discarded, works].map(get));
        const before = await state();
        const joined = async (bulletinId: string, ...drafts: { id: string; version: number }[]) => (await new JoinDrafts(deps).execute({ actor: publisher, bulletinId, drafts })).unwrapErr();
        const one = { id: gone, version: 1 };
        expect([await joined(stays, { ...one, version: 2 }), await joined(stays, one, { id: open, version: 2 }), await joined(stays, one, { id: discarded, version: 2 })]).toEqual([expect.any(ConcurrencyError), expect.any(BulletinPublishedError), expect.any(BulletinDiscardedError)]);
        expect([await joined(closed, one), await joined(discarded, one)]).toEqual([expect.any(BulletinClosedError), expect.any(BulletinDiscardedError)]);
        expect([await joined(works, one), await joined(stays, one, { id: works, version: 1 })]).toEqual(Array(2).fill(new InvalidBulletinDataError('kind')));
        const ofPerson = { id: stays, version: 1 }; // what a person wrote does not go into what an alert prepared
        expect([await joined(gone, { ...one, id: gone.toUpperCase() }), await joined(stays, one, one), await joined(gone, ofPerson)]).toEqual(Array(3).fill(new InvalidBulletinDataError('drafts')));
        for (const id of [NOTHING, 'not-an-id']) expect([await joined(id, one), await joined(stays, one, { id, version: 1 })]).toEqual(Array(2).fill(expect.any(BulletinNotFoundError)));
        expect(await state()).toEqual(before);
      });
    });

    it('shows the last 100 one by one in its page, the newest first, with the identifier its tool gave each', async () => {
      const id = await prepared(login);
      for (let i = 0; i <= 100; i += 1) await fires(id, ['auth-api'], { from: GRAFANA, identifier: `group-${i}` });
      const { total, latest } = (await get(id)).alerts!;
      expect([total, latest.length, latest.at(-1)?.identifier]).toEqual([101, 100, 'group-1']);
      expect(latest[0]).toEqual({ id: expect.any(String) as string, source: 'Grafana de datos', identifier: 'group-100', services: few('auth-api'), firstFiredAt: clock.now(), lastFiredAt: clock.now(), times: 1, recoveredAt: null });
    });

    it('keep the draft they joined an incident, also once they recovered', async () => {
      const id = await create();
      const save = (version: number, next: IncidentDraftInput | MaintenanceDraftInput) => new ChangeBulletinDraft(deps).execute({ actor: publisher, bulletinId: id, version, draft: next });
      (await save(1, maintenance())).unwrap();
      (await save(2, draft())).unwrap();
      const alert = await fires(id, ['auth-api']);
      expect((await save(3, maintenance())).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
      await recovers(alert);
      expect((await save(3, maintenance())).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
      expect((await save(3, draft({ title: 'Lentitud' }))).isOk()).toBe(true);
    });

    it('says nothing of one that has none', async () => {
      const id = await create();
      expect([(await lists()).drafts[0]?.alerts, (await get(id)).alerts]).toEqual([null, null]);
    });
  });

  it('keeps up to 100 drafts, and one more once another is discarded or published', async () => {
    const drafts: string[] = [];
    for (let kept = 0; kept < 100; kept += 1) drafts.push(await create());
    const another = () => new CreateBulletinDraft(deps).execute({ actor: publisher, draft: draft() });
    expect((await another()).unwrapErr()).toEqual(new BulletinDraftLimitReachedError(100));
    expect((await new ListBulletins(deps).execute({ actor: publisher })).unwrap().drafts).toHaveLength(100);
    (await new DiscardBulletinDraft(deps).execute({ actor: publisher, bulletinId: drafts[0]!, version: 1 })).unwrap();
    expect((await another()).isOk()).toBe(true);
    (await new PublishBulletin(deps).execute({ actor: publisher, bulletinId: drafts[1]!, version: 1 })).unwrap();
    expect((await another()).isOk()).toBe(true);
  });

  it('shows a bulletin with its names, its updates and which widgets see it', async () => {
    const id = await publish({ components: [{ componentId: login, impact: 'DOWN' }, { componentId: upload, impact: 'DEGRADED' }] });
    const at = clock.now();
    const ada = { agentId: AUTHOR, displayName: 'Ada' };
    expect(await get(id)).toEqual({
      id, version: 2, kind: 'INCIDENT', title: 'No se puede ingresar', stage: 'INVESTIGATING',
      components: [{ id: login, name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: false }, { id: upload, name: 'Documentos', groupName: 'iBuilder', impact: 'DEGRADED', archived: false }],
      companies: null, startedAt: at, schedule: null, createdAt: at, createdBy: ada, untouched: false, publishedAt: at, closedAt: null, discarded: null, affectedCount: 0, canSeeAffected: false, linkedTicketCount: 0, linkedProducts: [], draftText: null,
      updates: [{ id: expect.any(String) as string, stage: 'INVESTIGATING', text: 'Estamos revisando.', at, author: ada, editedAt: null }],
      widgets: [
        { kind: 'PRODUCT', id: DESK, name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'], componentIds: [login, upload] },
        { kind: 'PRODUCT', id: OTHER_SYSTEM, name: 'Agilice', products: ['Agilice'], componentIds: [] },
      ],
      statusPages: [],
      alerts: null,
    });
    expect((await get(await create())).draftText).toBe('Estamos revisando.');
  });

  // §8: before it is published too, because publishing it is what makes it public.
  it('says which public pages that are on tell it, with the components that each one names', async () => {
    const inGroup = async (name: string, groupId: string | null) => (await new CreateServiceComponent(catalogDeps).execute({ actor: admin, name, groupId, ...(groupId === null ? { visibility: { kind: 'ALL' as const } } : {}) })).unwrap().componentId;
    const groupOf = async (name: string) => (await new CreateComponentGroup(catalogDeps).execute({ actor: admin, name, visibility: { kind: 'ALL' } })).unwrap().groupId;
    const [other, off, empty] = [await groupOf('Agilice'), await groupOf('Apagado'), await groupOf('Vacío')];
    const [alone, hidden] = [await inGroup('Correo', null), await inGroup('Oculto', off)];
    await inGroup('Firma', other);
    const change = async (work: (pages: StatusPages, ctx: Parameters<StatusPages['turnOn']>[2]) => unknown) => {
      const pages = (await statusPages.findByTenant(TEST_TENANT_ID)).unwrapOr(StatusPages.open(TEST_TENANT_ID));
      work(pages, deps.contexts.create({ actor: admin }));
      (await statusPages.save(pages)).unwrap();
    };
    const impact = 'DOWN' as const;
    const from = draft({ components: [login, alone, hidden].map((componentId) => ({ componentId, impact })) });
    const sketch = await createFrom(from);
    expect((await get(sketch)).statusPages).toEqual([]);

    await change((pages, ctx) => [{ groupId: null, name: 'general' }, { groupId: empty, name: 'Vacío' }, { groupId: other, name: 'Agilice' }, { groupId: group, name: 'iBuilder' }].forEach((page) => pages.turnOn(page, [], ctx)));
    const ofGroups = [{ groupId: group, name: 'iBuilder', componentIds: [login], shown: true }, { groupId: other, name: 'Agilice', componentIds: [], shown: false }];
    expect((await get(sketch)).statusPages).toEqual([...ofGroups, { groupId: null, name: null, componentIds: [login], shown: true }]);

    await change((pages, ctx) => pages.configure({ showsUngrouped: true }, ctx).unwrap());
    const everywhere = [...ofGroups, { groupId: null, name: null, componentIds: [login, alone], shown: true }];
    expect((await get(await publishFrom(from))).statusPages).toEqual(everywhere);

    // What is for some companies is for nobody who reads a page without saying who they are.
    const some = await createFrom({ ...from, audience: { kind: 'SOME', companyIds: [NORTH.id] } });
    expect((await get(some)).statusPages).toEqual(everywhere.map((page) => ({ ...page, shown: false })));
  });

  it('shows a maintenance with its window, and moves it while it is open', async () => {
    const id = await publishFrom(maintenance());
    const schedule = { startsAt: inHours(48), endsAt: inHours(50), visibleFrom: null };
    expect(await get(id)).toMatchObject({ kind: 'MAINTENANCE', stage: 'SCHEDULED', startedAt: null, schedule, components: [{ id: upload, name: 'Documentos', impact: null }] });
    const moved = { ...schedule, endsAt: inHours(51), visibleFrom: inHours(24) };
    const change = (description: Written | MaintenanceDraftInput, version: number) => new ChangeBulletin(deps).execute({ actor: publisher, bulletinId: id, version, description });
    (await change(maintenance({ components: [{ componentId: upload.toUpperCase() }], schedule: moved }), 2)).unwrap();
    expect((await new ListBulletins(deps).execute({ actor: publisher })).unwrap().open).toMatchObject([{ id, kind: 'MAINTENANCE', schedule: moved }]);
    expect((await change(draft(), 3)).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
  });

  it('says which companies it is for, by their name, and only companies of the organization', async () => {
    const audience = { kind: 'SOME', companyIds: [SOUTH.id.toUpperCase(), NORTH.id] } as const;
    const id = await publish({ audience });
    expect((await get(id)).companies).toEqual([SOUTH, NORTH]);
    expect((await get(await create({ audience: { kind: 'SOME', companyIds: [] } }))).companies).toEqual([]);
    await publish();
    const { open, drafts } = (await new ListBulletins(deps).execute({ actor: inDesk('VIEWER') })).unwrap();
    expect([open.map((b) => b.companyCount), drafts.map((b) => b.companyCount)]).toEqual([[null, 2], [0]]);
    const unknown = { audience: { kind: 'SOME', companyIds: [NORTH.id, NOTHING] } } as const;
    expect((await new CreateBulletinDraft(deps).execute({ actor: publisher, draft: draft(unknown) })).unwrapErr()).toEqual(new InvalidBulletinDataError('audience'));
    expect((await new ChangeBulletin(deps).execute({ actor: publisher, bulletinId: id, version: 2, description: draft(unknown) })).unwrapErr()).toEqual(new InvalidBulletinDataError('audience'));
    (await new ChangeBulletin(deps).execute({ actor: publisher, bulletinId: id, version: 2, description: draft() })).unwrap();
    expect((await get(id)).companies).toBeNull();
  });

  // §9: «Quien solo tiene este rol ve cuántos hay vinculados, nunca cuáles».
  it('says how many tickets are linked to each one, a maintenance too, to everybody who reads it, and nothing of a draft', async () => {
    const [incident, planned, solved, sketch] = [await publish(), await publishFrom(maintenance()), await publish(), await create()];
    (await resolve(solved)).unwrap();
    for (const [id, count] of [[incident, 7], [solved, 2], [sketch, 1]] as const) tickets.linked.set(id, count);
    for (const actor of [publisher, inDesk('VIEWER')]) {
      const { open, drafts } = (await new ListBulletins(deps).execute({ actor })).unwrap();
      expect([...open, ...drafts].map((b) => [b.id, b.linkedTicketCount])).toEqual([[planned, 0], [incident, 7], [sketch, null]]);
      expect((await new ListPastBulletins(deps).execute({ actor, state: 'CLOSED' })).unwrap().items.map((b) => b.linkedTicketCount)).toEqual([2]);
    }
    expect([(await get(incident)).linkedTicketCount, (await get(sketch)).linkedTicketCount]).toEqual([7, null]);
  });

  // §5: each product answers its own, so whoever reads it is told of which ones they are, with a role in them or not.
  it('names, in its page, the products of its linked tickets, with how many each one has and how many are still open, the most first', async () => {
    const [incident, sketch] = [await publish(), await create()];
    const gone = { productId: NOTHING, count: 1, openCount: 1 };
    const ofEach = [{ productId: OTHER_SYSTEM, count: 2, openCount: 0 }, { productId: DESK, count: 5, openCount: 3 }, { productId: THIRD_SYSTEM, count: 2, openCount: 2 }, gone];
    for (const id of [incident, sketch]) tickets.byProduct.set(id, ofEach);
    for (const actor of [publisher, inDesk('VIEWER')])
      expect((await new GetBulletin(deps).execute({ actor, bulletinId: incident })).unwrap().linkedProducts).toEqual([
        { productId: DESK, productName: 'Mesa de Ayuda', count: 5, openCount: 3 },
        { productId: OTHER_SYSTEM, productName: 'Agilice', count: 2, openCount: 0 },
        { productId: THIRD_SYSTEM, productName: 'Tecnología', count: 2, openCount: 2 },
      ]);
    expect((await get(sketch)).linkedProducts).toEqual([]);
  });

  it('offers the companies by name, a page at a time, to whoever writes one', async () => {
    const page = async (cursor?: string) => (await new ListBulletinCompanies(deps).execute({ actor: publisher, limit: 1, cursor })).unwrap();
    const newest = await page();
    expect([newest.items, await page(newest.nextCursor!)]).toEqual([[SOUTH], { items: [NORTH], nextCursor: null }]);
    expect((await new ListBulletinCompanies(deps).execute({ actor: publisher, cursor: 'nope' })).unwrapErr()).toEqual(new InvalidListQueryError('cursor'));
  });

  it('lists the open ones, the drafts and how many are closed, newest first, and pages the closed', async () => {
    const [first, second, third, open, sketch] = [await publish(), await publish(), await publish(), await publish(), await create({ title: 'Borrador', text: '' })];
    for (const id of [first, second, third]) (await resolve(id)).unwrap();
    const list = (await new ListBulletins(deps).execute({ actor: inDesk('VIEWER') })).unwrap();
    expect([list.open.map((b) => b.id), list.drafts.map((b) => [b.id, b.stage, b.lastUpdate]), list.closedCount]).toEqual([[open], [[sketch, 'INVESTIGATING', null]], 3]);
    expect(list.open[0]).toMatchObject({ components: [{ name: 'Ingreso', groupName: 'iBuilder' }], lastUpdate: { text: 'Estamos revisando.', author: { displayName: 'Ada' } } });
    const page = async (cursor?: string) => (await new ListPastBulletins(deps).execute({ actor: publisher, state: 'CLOSED', limit: 2, cursor })).unwrap();
    const newest = await page();
    expect([newest.items.map((b) => b.id), (await page(newest.nextCursor!)).items.map((b) => b.id), (await page(newest.nextCursor!)).nextCursor]).toEqual([[third, second], [first], null]);
    expect((await new ListPastBulletins(deps).execute({ actor: publisher, state: 'CLOSED', cursor: 'nope' })).unwrapErr()).toEqual(new InvalidListQueryError('cursor'));
  });

  it('takes the state of each component, and the worst for its group, from the open published ones only', async () => {
    const states = async () => (await catalog()).groups.map((g) => [g.state, ...g.components.map((c) => c.state)]);
    await create();
    expect(await states()).toEqual([['OPERATIONAL', 'OPERATIONAL', 'OPERATIONAL']]);
    const down = await publish();
    await publish({ components: [{ componentId: login, impact: 'DEGRADED' }, { componentId: upload, impact: 'DEGRADED' }] });
    expect(await states()).toEqual([['DOWN', 'DOWN', 'DEGRADED']]);
    (await resolve(down)).unwrap();
    expect(await states()).toEqual([['DEGRADED', 'DEGRADED', 'DEGRADED']]);
  });

  it('tells a component under maintenance from one that fails, only while somebody says that it is under way', async () => {
    const states = async () => (await catalog()).groups.map((g) => [g.state, ...g.components.map((c) => c.state)]);
    const id = await publishFrom(maintenance());
    const post = (stage: 'IN_PROGRESS' | 'FINISHED', version: number) => new PostBulletinUpdate(deps).execute({ actor: publisher, bulletinId: id, version, update: { stage, text: 'x' } });
    clock.advance({ seconds: 49 * 3600 });
    expect(await states()).toEqual([['OPERATIONAL', 'OPERATIONAL', 'OPERATIONAL']]);
    (await post('IN_PROGRESS', 2)).unwrap();
    expect(await states()).toEqual([['MAINTENANCE', 'OPERATIONAL', 'MAINTENANCE']]);
    await publish({ components: [{ componentId: login, impact: 'DEGRADED' }] });
    expect(await states()).toEqual([['DEGRADED', 'DEGRADED', 'MAINTENANCE']]);
    (await post('FINISHED', 3)).unwrap();
    expect(await states()).toEqual([['DEGRADED', 'DEGRADED', 'OPERATIONAL']]);
  });

  it('archives a component that a bulletin names, even a draft or a closed one, and deletes any other', async () => {
    const id = await publish();
    (await resolve(id)).unwrap();
    const remove = (componentId: string) => new DeleteServiceComponent(catalogDeps).execute({ actor: admin, componentId });
    (await remove(login)).unwrap();
    (await remove(upload)).unwrap();
    expect((await deps.catalogs.findByTenant(TEST_TENANT_ID)).unwrap().toSnapshot().components.map((c) => [c.id, c.archived])).toEqual([[login, true]]);
    expect((await catalog()).groups[0]?.components).toEqual([]);
    expect((await new CreateBulletinDraft(deps).execute({ actor: publisher, draft: draft() })).unwrapErr()).toEqual(new InvalidBulletinDataError('components'));
    (await new DeleteComponentGroup(catalogDeps).execute({ actor: admin, groupId: group })).unwrap();
    expect((await catalog()).groups).toEqual([]);
    expect((await get(id)).components).toEqual([{ id: login, name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: true }]);
  });
});
