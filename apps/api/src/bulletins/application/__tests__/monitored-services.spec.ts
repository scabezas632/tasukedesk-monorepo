import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMonitoringKeySecrets } from '../../../../test/fakes/fake-monitoring-key-secrets.js';
import { UnlimitedRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryMonitoredServiceStore } from '../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { MAX_MONITORED_SERVICES, MonitoredService } from '../../domain/monitored-service.js';
import { MonitoringConnection } from '../../domain/monitoring-connection.js';
import type { SignalContent } from '../../domain/monitoring-signal.js';
import { InvalidMonitoredServiceDataError, MonitoredServiceLimitReachedError, MonitoredServiceNotFoundError, MonitoringNotAllowedError } from '../../domain/monitoring.errors.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import { AddMonitoredServices, AssignMonitoredService, ListMonitoredServices, RemoveMonitoredService } from '../monitored-services.js';
import type { MonitoredServiceDeps, MonitoredServiceReadingDeps } from '../monitored-services.js';
import { MonitoringPolicy } from '../monitoring.policy.js';
import { ProcessMonitoringSignal } from '../process-monitoring-signal.js';
import { ReceiveMonitoringSignal } from '../receive-monitoring-signal.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const [SYSTEM, SIGN_IN, BILLING, OLD, STATUS] = ['a1', 'c1', 'c2', 'c3', 'c4'].map((end) => `019a0000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const publisher = agent({ bulletinPublisher: true });
const others: ReadonlyArray<readonly [string, ActorRef]> = [
  ['a product administrator', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] })],
  ['an agent with only Dojo roles', agent({ knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] })],
  ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: PRODUCT, productId: PRODUCT, companyScope: false }],
  ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: PRODUCT, scopes: ['tickets:read'] }],
  ['a monitoring tool', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: PRODUCT }],
];

describe('the services of the monitoring (ADR-0173 §7)', () => {
  let clock: FakeClock;
  let store: InMemoryMonitoredServiceStore;
  let monitoring: InMemoryMonitoringStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let scheduler: InMemoryScheduler;
  let deps: MonitoredServiceDeps & MonitoredServiceReadingDeps;
  let processSignal: ProcessMonitoringSignal;

  beforeEach(async () => {
    clock = new FakeClock();
    [store, monitoring, catalogs] = [new InMemoryMonitoredServiceStore(), new InMemoryMonitoringStore(), new InMemoryServiceCatalogRepository()];
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    deps = { services: store, table: store, reader: monitoring, catalogs, policy: new MonitoringPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
    processSignal = new ProcessMonitoringSignal({ ...deps, catalogs, scheduler, signals: monitoring.signals, alerts: new InMemoryMonitoringAlertStore(), bulletins: new InMemoryBulletinStore() });
    const component = (id: string, name: string, over: object = {}) => ({ id, name, description: null, groupId: SYSTEM, visibility: null, archived: false, ...over });
    await catalogs.save(
      ServiceCatalog.fromSnapshot({
        id: TEST_TENANT_ID,
        version: 0,
        groups: [{ id: SYSTEM, name: 'iBuilder', visibility: { kind: 'ALL' }, archived: false }],
        components: [component(SIGN_IN, 'Ingreso'), component(BILLING, 'Facturación'), component(OLD, 'Antiguo', { archived: true }), component(STATUS, 'Correo', { groupId: null, visibility: { kind: 'ALL' } })],
      }),
    );
  });

  const add = (names: readonly string[], componentIds: readonly string[] = [SIGN_IN], actor = publisher) => new AddMonitoredServices(deps).execute({ actor, names, componentIds });
  const assign = (serviceId: string, componentIds: readonly string[], actor = publisher) => new AssignMonitoredService(deps).execute({ actor, serviceId, componentIds });
  const remove = (serviceId: string, actor = publisher) => new RemoveMonitoredService(deps).execute({ actor, serviceId });
  const list = async (actor = publisher) => (await new ListMonitoredServices(deps).execute({ actor })).unwrap();
  /** Every service with the names of its components. */
  const table = async () => (await list()).map(({ name, components }) => [name, components.map((component) => component.name)]);
  const idOf = async (name: string) => (await list()).find((service) => service.name === name)?.id ?? '';

  const connect = async (name = 'New Relic'): Promise<string> => {
    const { prefix, secretHash } = new FakeMonitoringKeySecrets().generate();
    const connection = MonitoringConnection.create({ tool: 'NEW_RELIC', name, key: { prefix, secretHash }, createdBy: ADA }, deps.contexts.create({ actor: publisher })).unwrap();
    await monitoring.save(connection);
    return connection.id;
  };
  /** A signal of that connection arrives, and its work waits. */
  const arrives = async (connectionId: string, services: readonly string[], word = 'ACTIVATED') => {
    const said: SignalContent = { alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, word, services };
    const receive = new ReceiveMonitoringSignal({ connections: monitoring, messages: { read: () => said }, signals: monitoring.signals, scheduler, pace: new UnlimitedRateLimiter(), unitOfWork: deps.unitOfWork, contexts: deps.contexts });
    (await receive.execute({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId }, message: new Uint8Array() })).unwrap();
  };
  /** Does the work that waits. It stays there: a worker that dies after it leaves it to be done again. */
  const work = async () => {
    for (const { payload } of scheduler.pending()) await processSignal.execute({ tenantId: TEST_TENANT_ID, signalId: String(payload['signalId']) });
  };
  /** An alert of that connection, with its work done. */
  const alert = async (connectionId: string, services: readonly string[], word?: string) => {
    await arrives(connectionId, services, word);
    await work();
  };

  describe('what an alert does', () => {
    it('keeps a service that nobody knew, without a component, and says when it came and from where', async () => {
      const connectionId = await connect();
      await add(['auth-api'], [SIGN_IN]);
      clock.advance({ minutes: 5 });
      await alert(connectionId, ['Auth-API', 'ibuilder-api']);
      const last = { lastAlertAt: clock.now(), lastAlertBy: { id: connectionId, name: 'New Relic', tool: 'NEW_RELIC' } };
      expect(await list()).toEqual([
        { id: expect.any(String), name: 'auth-api', components: [{ id: SIGN_IN, name: 'Ingreso', groupName: 'iBuilder' }], ...last },
        { id: expect.any(String), name: 'ibuilder-api', components: [], ...last },
      ]);
      expect(store.outbox.map((event) => event.type)).toEqual(['bulletins.monitored-service-added']); // the one that somebody added
    });

    it('says when an alert came, however late its work is done, and the same when it is done twice', async () => {
      const connectionId = await connect();
      await arrives(connectionId, ['auth-api']);
      const cameAt = clock.now();
      clock.advance({ minutes: 10 });
      await work();
      const once = await list();
      expect(once).toMatchObject([{ name: 'auth-api', components: [], lastAlertAt: cameAt }]);
      await assign(once[0]!.id, [SIGN_IN]);
      await work();
      expect(await list()).toMatchObject([{ id: once[0]!.id, components: [{ id: SIGN_IN }], lastAlertAt: cameAt }]);
    });

    it('does nothing for a signal that is no longer kept', async () => {
      await processSignal.execute({ tenantId: TEST_TENANT_ID, signalId: UNKNOWN });
      expect(await list()).toEqual([]);
    });

    it('keeps nothing of a signal that recovered or that was ignored', async () => {
      const connectionId = await connect();
      await add(['auth-api']);
      for (const word of ['CLOSED', 'CREATED']) await alert(connectionId, ['auth-api', 'ibuilder-api'], word);
      expect((await list()).map(({ name, lastAlertAt }) => [name, lastAlertAt])).toEqual([['auth-api', null]]);
    });

    it('keeps the alert, and no more services, once the table is full', async () => {
      const connectionId = await connect();
      for (let i = 0; i < MAX_MONITORED_SERVICES - 1; i += 1) await store.keepArrived(MonitoredService.arrived(`service-${i}`, deps.contexts.create({ actor: publisher })));
      await alert(connectionId, ['one-more', 'and-another', 'service-0']);
      const services = await list();
      expect([services.length, services.filter((service) => service.lastAlertAt !== null).map((service) => service.name)]).toEqual([MAX_MONITORED_SERVICES, ['one-more', 'service-0']]);
      expect(await monitoring.signals.page({ connectionId, ignoredOnly: false, limit: 10 })).toHaveLength(1);
      expect((await add(['by-hand'])).unwrapErr()).toBeInstanceOf(MonitoredServiceLimitReachedError);
      expect((await add(['service-0'])).isOk()).toBe(true); // it is there already
    });

    it('counts one service written in two ways once, so it takes the place of no other', async () => {
      const connectionId = await connect();
      for (let i = 0; i < MAX_MONITORED_SERVICES - 2; i += 1) await store.keepArrived(MonitoredService.arrived(`service-${i}`, deps.contexts.create({ actor: publisher })));
      await alert(connectionId, ['One-More', 'one-more', 'and-another']);
      expect((await list()).filter((service) => service.lastAlertAt !== null).map((service) => service.name)).toEqual(['and-another', 'one-more']);
    });
  });

  describe('what somebody says of them', () => {
    it('adds several at once with the same components, each once', async () => {
      expect((await add(['auth-api', ' payments-api ', 'AUTH-API'], [SIGN_IN, BILLING.toUpperCase()])).isOk()).toBe(true);
      expect(await table()).toEqual([['auth-api', ['Ingreso', 'Facturación']], ['payments-api', ['Ingreso', 'Facturación']]]);
      expect((await list()).map(({ lastAlertAt, lastAlertBy }) => [lastAlertAt, lastAlertBy])).toEqual([[null, null], [null, null]]);
    });

    it('gives one that is in the table more components, and keeps the ones it had', async () => {
      await add(['auth-api'], [SIGN_IN]);
      await add(['Auth-API', 'payments-api'], [BILLING]);
      expect(await table()).toEqual([['auth-api', ['Ingreso', 'Facturación']], ['payments-api', ['Facturación']]]);
      const written = store.outbox.length;
      await add(['auth-api'], [SIGN_IN]); // nothing new
      expect(store.outbox).toHaveLength(written);
    });

    it('adds none of them when one cannot be', async () => {
      for (const [names, componentIds, field] of [[['auth-api', ' \u0007'], [SIGN_IN], 'names'], [['auth-api'], [OLD], 'componentIds'], [['auth-api'], [UNKNOWN], 'componentIds'], [['auth-api'], ['not-an-id'], 'componentIds'], [['auth-api'], [], 'componentIds']] as const) {
        const refused = (await add(names, componentIds)).unwrapErr();
        expect(refused).toBeInstanceOf(InvalidMonitoredServiceDataError);
        expect(refused).toMatchObject({ field });
      }
      expect(await list()).toEqual([]);
    });

    it('changes the components of one, to none too, in any spelling of its id', async () => {
      await add(['auth-api'], [SIGN_IN]);
      const id = await idOf('auth-api');
      expect((await assign(id.toUpperCase(), [BILLING, STATUS])).isOk()).toBe(true);
      expect((await list())[0]?.components).toEqual([{ id: BILLING, name: 'Facturación', groupName: 'iBuilder' }, { id: STATUS, name: 'Correo', groupName: null }]);
      expect((await assign(id, [OLD])).unwrapErr()).toMatchObject({ field: 'componentIds' });
      expect((await assign(id, [])).isOk()).toBe(true);
      expect(await table()).toEqual([['auth-api', []]]);
    });

    it('waits for a component again when the ones it had are gone', async () => {
      await add(['auth-api'], [SIGN_IN]);
      const catalog = (await catalogs.findByTenant(TEST_TENANT_ID)).unwrap();
      catalog.deleteComponent(SIGN_IN, true, deps.contexts.create({ actor: publisher })).unwrap(); // a bulletin names it, so it is archived
      await catalogs.save(catalog);
      expect(await table()).toEqual([['auth-api', []]]);
      await add(['auth-api'], [BILLING]);
      expect(await table()).toEqual([['auth-api', ['Facturación']]]);
    });

    it('removes one, and its next alert brings it back without a component', async () => {
      const connectionId = await connect();
      await add(['auth-api']);
      expect((await remove(await idOf('auth-api'))).isOk()).toBe(true);
      expect([await list(), store.outbox.map((event) => event.type).at(-1)]).toEqual([[], 'bulletins.monitored-service-removed']);
      await alert(connectionId, ['auth-api']);
      expect(await table()).toEqual([['auth-api', []]]);
    });

    it('finds only what exists', async () => {
      for (const unknown of [UNKNOWN, 'not-an-id']) for (const answer of [await assign(unknown, [SIGN_IN]), await remove(unknown)]) expect(answer.unwrapErr()).toBeInstanceOf(MonitoredServiceNotFoundError);
    });

    it('tells who came second that somebody changed it first', async () => {
      await add(['auth-api']);
      const id = await idOf('auth-api');
      store.save = () => Promise.resolve(Err(new ConcurrencyError('MonitoredService', id)));
      for (const answer of [await assign(id, [BILLING]), await remove(id), await add(['payments-api'])]) expect(answer.unwrapErr()).toBeInstanceOf(ConcurrencyError);
    });
  });

  it.each(others)('lets %s neither see nor change them', async (_, actor) => {
    await add(['auth-api']);
    const id = await idOf('auth-api');
    const answers = [await new ListMonitoredServices(deps).execute({ actor }), await add(['payments-api'], [SIGN_IN], actor), await assign(id, [], actor), await assign(UNKNOWN, [], actor), await remove(id, actor)];
    for (const answer of answers) expect(answer.unwrapErr()).toBeInstanceOf(MonitoringNotAllowedError);
    expect(await table()).toEqual([['auth-api', ['Ingreso']]]);
  });

  it('lets the administrator of the organization do the same as who publishes', async () => {
    const admin = agent({ tenantAdmin: true });
    await add(['auth-api'], [SIGN_IN], admin);
    const [service] = await list(admin);
    expect([(await assign(service?.id ?? '', [BILLING], admin)).isOk(), (await remove(service?.id ?? '', admin)).isOk()]).toEqual([true, true]);
  });

  it('is of one organization: another one neither sees it nor names its components', async () => {
    await add(['auth-api']);
    const id = await idOf('auth-api');
    await inTenant(OTHER_TENANT_ID, async () => {
      const outsider = agent({ tenantId: OTHER_TENANT_ID, bulletinPublisher: true });
      expect(await list(outsider)).toEqual([]);
      expect((await add(['auth-api'], [SIGN_IN], outsider)).unwrapErr()).toMatchObject({ field: 'componentIds' });
      for (const answer of [await assign(id, [], outsider), await remove(id, outsider)]) expect(answer.unwrapErr()).toBeInstanceOf(MonitoredServiceNotFoundError);
    });
    expect(await table()).toEqual([['auth-api', ['Ingreso']]]);
  });
});
