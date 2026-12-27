import { AsyncLocalStorage } from 'node:async_hooks';
import { bulletinsEventSchemas } from '@tasuke/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { BulletinPolicy } from '../../../application/bulletin.policy.js';
import { ChangeBulletinDraft, CreateBulletinDraft, DiscardBulletinDraft, PublishBulletin } from '../../../application/bulletin-writing.js';
import type { BulletinWritingDeps } from '../../../application/bulletin-writing.js';
import { ProcessMonitoringSignal } from '../../../application/process-monitoring-signal.js';
import type { ProcessMonitoringSignalDeps } from '../../../application/process-monitoring-signal.js';
import { DiscardRecoveredDraft } from '../../../application/recovered-drafts.js';
import { IgnoreSuggestedComponent } from '../../../application/suggested-components.js';
import { CreateServiceComponent, DeleteServiceComponent } from '../../../application/service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../../../application/service-catalog.policy.js';
import { InvalidBulletinDataError } from '../../../domain/bulletin.errors.js';
import type { Bulletin } from '../../../domain/bulletin.js';
import { MonitoredService } from '../../../domain/monitored-service.js';
import { receivedSignal } from '../../../domain/monitoring-signal.js';
import type { SignalOutcome } from '../../../domain/monitoring-signal.js';
import { BulletinSchema } from '../bulletin.schema.js';
import type { BulletinDoc } from '../bulletin.schema.js';
import { MongoBulletinStore } from '../mongo-bulletin.store.js';
import { MongoMonitoredServiceStore } from '../mongo-monitored-service.store.js';
import { MongoMonitoringAlertStore } from '../mongo-monitoring-alert.store.js';
import { MongoMonitoringSignalStore } from '../mongo-monitoring-signal.store.js';
import { MongoServiceCatalogRepository } from '../mongo-service-catalog.repository.js';
import { MonitoredServiceSchema } from '../monitored-service.schema.js';
import type { MonitoredServiceDoc } from '../monitored-service.schema.js';
import { MonitoringAlertSchema } from '../monitoring-alert.schema.js';
import type { MonitoringAlertDoc } from '../monitoring-alert.schema.js';
import { MonitoringConnectionSchema } from '../monitoring-connection.schema.js';
import type { MonitoringConnectionDoc } from '../monitoring-connection.schema.js';
import { MonitoringSignalSchema } from '../monitoring-signal.schema.js';
import type { MonitoringSignalDoc } from '../monitoring-signal.schema.js';
import { ServiceCatalogSchema } from '../service-catalog.schema.js';
import type { ServiceCatalogDoc } from '../service-catalog.schema.js';

const [ADA, CONNECTION] = ['019a0000-0000-7000-8000-0000000000f1', '019a0000-0000-7000-8000-0000000000a1'];
const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] } as const;
const ROUNDS = 12;

/** `port` as it is, except that somebody else acts once, just before its `method` is called: outside the unit of work in progress, as another request or another replica does. */
const interrupted = <T extends object>(port: T, method: keyof T, act: () => Promise<unknown>): T => {
  const elsewhere = AsyncLocalStorage.snapshot();
  let acted = false;
  return new Proxy(port, {
    get: (target, name) => async (...args: unknown[]) => {
      if (name === method && !acted) {
        acted = true;
        await elsewhere(act);
      }
      return (Reflect.get(target, name) as (...given: unknown[]) => unknown).apply(target, args);
    },
  });
};

/** The work of a signal over the real store, while something else happens to the same incident: what no double can say. */
describe('the work of a signal at the same moment as something else (ADR-0173 §6)', () => {
  let db: TestDatabase;
  let bulletins: MongoBulletinStore;
  let alerts: MongoMonitoringAlertStore;
  let signals: MongoMonitoringSignalStore;
  let services: MongoMonitoredServiceStore;
  let deps: BulletinWritingDeps;
  let working: ProcessMonitoringSignalDeps;
  let administering: ConstructorParameters<typeof DeleteServiceComponent>[0];
  let wipe: () => Promise<void>;
  let components: Record<'signIn' | 'billing', string>;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  beforeAll(async () => {
    db = await openTestDatabase();
    const { connection } = db;
    const [bulletinDocs, alertDocs, signalDocs, serviceDocs, catalogDocs, connectionDocs, outbox] = [
      connection.model<BulletinDoc>('Bulletin', BulletinSchema),
      connection.model<MonitoringAlertDoc>('MonitoringAlert', MonitoringAlertSchema),
      connection.model<MonitoringSignalDoc>('MonitoringSignal', MonitoringSignalSchema),
      connection.model<MonitoredServiceDoc>('MonitoredService', MonitoredServiceSchema),
      connection.model<ServiceCatalogDoc>('ServiceCatalog', ServiceCatalogSchema),
      connection.model<MonitoringConnectionDoc>('MonitoringConnection', MonitoringConnectionSchema),
      connection.model<OutboxDoc>('Outbox', OutboxSchema),
    ] as const;
    await Promise.all([bulletinDocs.init(), alertDocs.init(), signalDocs.init(), serviceDocs.init(), catalogDocs.init(), connectionDocs.init(), outbox.init()]);
    wipe = async () => void (await Promise.all([bulletinDocs.deleteMany({}), alertDocs.deleteMany({}), signalDocs.deleteMany({}), outbox.deleteMany({})]));
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const catalogs = new MongoServiceCatalogRepository(scoped(catalogDocs), writer);
    [bulletins, alerts, services] = [new MongoBulletinStore(scoped(bulletinDocs), writer), new MongoMonitoringAlertStore(scoped(alertDocs)), new MongoMonitoredServiceStore(scoped(serviceDocs), writer)];
    signals = new MongoMonitoringSignalStore(scoped(signalDocs), scoped(connectionDocs));
    deps = { bulletins, alerted: bulletins, alerts, services, catalogs, companies: new InMemoryBulletinCompanies(), policy: new BulletinPolicy(), unitOfWork, scheduler: new InMemoryScheduler(new FakeIdGenerator()), contexts };
    working = { signals, services, catalogs, alerts, bulletins, scheduler: deps.scheduler, unitOfWork, contexts };
    administering = { catalogs, bulletins, widgets: { widgets: () => Promise.resolve([]) }, policy: new ServiceCatalogPolicy(), unitOfWork, contexts };
    components = { signIn: await component('Ingreso'), billing: await component('Facturación') };
    await maps('auth-api', [components.signIn]);
    await maps('auth-and-billing', [components.signIn, components.billing]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(() => wipe());

  const component = async (name: string) => (await new CreateServiceComponent(administering).execute({ actor, name })).unwrap().componentId;
  const maps = async (name: string, componentIds: readonly string[]) => (await services.save(MonitoredService.add({ name, componentIds }, () => true, contexts.create({ actor })).unwrap())).unwrap();
  /** Keeps a signal, whose work waits. */
  const arrives = async (word: 'fired' | 'closed', alert: string, names: readonly string[]): Promise<string> => {
    const said = { alert: { hash: alert.padEnd(64, '0'), shown: alert }, word, services: names };
    const signal = receivedSignal(CONNECTION, said, contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: CONNECTION } }));
    await signals.record(signal);
    return signal.id;
  };
  const work = (signalId: string, over: Partial<ProcessMonitoringSignalDeps> = {}) => new ProcessMonitoringSignal({ ...working, ...over }).execute({ tenantId: TEST_TENANT_ID, signalId });
  const outcomeOf = async (signalId: string): Promise<SignalOutcome | null> => (await signals.find(signalId)).unwrap().outcome;
  /** A draft that the first alert prepared. */
  const prepared = async (alert: string): Promise<string> => {
    const signalId = await arrives('fired', alert, ['auth-api']);
    await work(signalId);
    return (await outcomeOf(signalId))?.bulletinId ?? '';
  };
  const read = async (id: string) => (await bulletins.findById(id)).unwrap().toSnapshot();
  /** What an incident says of its alerts is what they say themselves. */
  const agrees = async (id: string, round: string): Promise<void> => {
    const [summary, own] = [(await bulletins.alertsOf([id])).get(id), await alerts.of(id, 100)];
    expect(summary, round).toMatchObject({ total: own.length, active: own.filter(({ recoveredAt }) => recoveredAt === null).length });
  };
  const written = () => ({ kind: 'INCIDENT' as const, title: 'No se puede ingresar', components: [{ componentId: components.signIn, impact: 'DOWN' as const }], audience: { kind: 'ALL' as const }, startedAt: null, stage: 'INVESTIGATING' as const, text: 'Estamos revisando.' });
  const works = () => ({ kind: 'MAINTENANCE' as const, title: 'Mantención', components: [{ componentId: components.signIn }], audience: { kind: 'ALL' as const }, schedule: { startsAt: null, endsAt: null, visibleFrom: null }, text: '' });
  const both = () => ({ ...written(), components: [components.signIn, components.billing].map((componentId) => ({ componentId, impact: 'DOWN' as const })) });
  const known = { component: () => true, company: () => true };
  /** Somebody changes a bulletin without naming a component, which would have to wait for the signal. */
  const somebody = async (id: string, does: (bulletin: Bulletin) => { unwrap(): void }): Promise<void> => {
    const bulletin = (await bulletins.findById(id)).unwrap();
    does(bulletin).unwrap();
    (await bulletins.save(bulletin)).unwrap();
  };

  it('writes nothing over what a person saves after it read the draft', async () => {
    const id = await prepared('a');
    const second = await arrives('fired', 'b', ['auth-and-billing']);
    await work(second, { bulletins: interrupted(bulletins, 'save', () => somebody(id, (bulletin) => bulletin.changeDraft(written(), known))) });
    expect(await outcomeOf(second)).toEqual({ did: 'JOINED', bulletinId: id, left: null });
    expect(await read(id)).toMatchObject({ version: 2, untouched: false, title: 'No se puede ingresar', components: [{ componentId: components.signIn, impact: 'DOWN' }], draft: { text: 'Estamos revisando.' } });
    expect((await bulletins.alertsOf([id])).get(id)).toMatchObject({ total: 2, active: 2 });
  });

  it('never lets a person save over what an alert added to the draft after they read it', async () => {
    const id = await prepared('a');
    const second = await arrives('fired', 'b', ['auth-and-billing']);
    const saving = new ChangeBulletinDraft({ ...deps, catalogs: interrupted(deps.catalogs, 'findToName', () => work(second)) });
    expect((await saving.execute({ actor, bulletinId: id, version: 1, draft: written() })).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    const both = [components.signIn, components.billing].map((componentId) => ({ componentId, impact: null }));
    expect(await read(id)).toMatchObject({ version: 2, untouched: true, title: 'Problemas en Ingreso y Facturación', components: both });
  });

  it('never discards for a person, without their seeing it, what an alert adds to the draft at that moment', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await prepared(`a${round}`);
      const second = await arrives('fired', `b${round}`, ['auth-and-billing']);
      const [, done] = await Promise.all([work(second), new DiscardBulletinDraft(deps).execute({ actor, bulletinId: id, version: 1 })]);
      const outcome = await outcomeOf(second);
      expect([outcome?.did, outcome?.bulletinId === id], `round ${round}`).toEqual(done.isOk() ? ['DRAFTED', false] : ['JOINED', true]);
      await wipe();
    }
  });

  it.each([['before', 'JOINED'], ['after', 'DRAFTED']] as const)('never leaves an alert in a draft that a person makes a maintenance of at that moment: the signal commits %s it', async (order, expected) => {
    const id = (await new CreateBulletinDraft(deps).execute({ actor, draft: written() })).unwrap().bulletinId;
    const signal = await arrives('fired', 'a', ['auth-api']);
    if (order === 'after') await work(signal, { bulletins: interrupted(bulletins, 'keepAlerts', () => somebody(id, (bulletin) => bulletin.changeDraft(works(), known))) });
    else {
      const making = new ChangeBulletinDraft({ ...deps, catalogs: interrupted(deps.catalogs, 'findToName', () => work(signal)) });
      expect((await making.execute({ actor, bulletinId: id, version: 1, draft: works() })).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
    }
    const outcome = await outcomeOf(signal);
    expect([outcome?.did, outcome?.bulletinId === id, (await read(id)).kind]).toEqual([expected, order === 'before', order === 'before' ? 'INCIDENT' : 'MAINTENANCE']);
  });

  it('prepares another draft when a person discards the one it was about to join', async () => {
    const id = await prepared('a');
    const second = await arrives('fired', 'b', ['auth-api']);
    await work(second, { bulletins: interrupted(bulletins, 'keepAlerts', () => somebody(id, (bulletin) => bulletin.discard(contexts.create({ actor })))) });
    const outcome = await outcomeOf(second);
    expect([outcome?.did, outcome?.bulletinId === id]).toEqual(['DRAFTED', false]);
    for (const incident of [id, outcome?.bulletinId ?? '']) expect((await bulletins.alertsOf([incident])).get(incident)).toMatchObject({ total: 1, active: 1 });
  });

  // A lease that runs out leaves the same task in two replicas.
  it('does the work of a signal once when another replica does it meanwhile', async () => {
    const first = await arrives('fired', 'a', ['auth-api']);
    await work(first, { catalogs: interrupted(working.catalogs, 'findToName', () => work(first)) });
    const [{ id } = { id: '' }, ...others] = await bulletins.openIncidents();
    expect([others, await outcomeOf(first)]).toEqual([[], { did: 'DRAFTED', bulletinId: id, left: null }]);
    const again = await arrives('fired', 'a', ['auth-api']);
    await work(again, { catalogs: interrupted(working.catalogs, 'findToName', () => work(again)) });
    const closed = await arrives('closed', 'a', []);
    await work(closed, { bulletins: interrupted(bulletins, 'keepAlerts', () => work(closed)) });
    expect(await outcomeOf(closed)).toEqual({ did: 'RECOVERED', bulletinId: id, left: 0 });
    expect(await alerts.of(id, 10)).toEqual([expect.objectContaining({ times: 2, recoveredAt: clock.now() })]);
    expect((await bulletins.alertsOf([id])).get(id)).toMatchObject({ total: 1, active: 0 });
  });

  // Whichever is first, the alert that fires is in a draft that somebody can still publish.
  it.each([['before', 'JOINED'], ['after', 'DRAFTED']] as const)('never discards a draft that an alert joins at that moment: the signal commits %s it', async (order, expected) => {
    const id = await prepared('a');
    await work(await arrives('closed', 'a', []));
    clock.advance({ minutes: 24 * 60 });
    const second = await arrives('fired', 'b', ['auth-api']);
    const discard = (over: Partial<ProcessMonitoringSignalDeps> = {}) => new DiscardRecoveredDraft({ ...working, ...over }).execute({ tenantId: TEST_TENANT_ID, bulletinId: id });
    if (order === 'before') expect((await discard({ bulletins: interrupted(bulletins, 'save', () => work(second)) })).isOk()).toBe(true);
    else await work(second, { bulletins: interrupted(bulletins, 'keepAlerts', () => discard()) });
    const outcome = await outcomeOf(second);
    expect([outcome?.did, outcome?.bulletinId === id]).toEqual([expected, order === 'before']);
    expect((await read(outcome?.bulletinId ?? '')).discarded).toBeNull();
    expect((await read(id)).discarded).toEqual(order === 'before' ? null : { at: clock.now(), by: null });
    for (const incident of new Set([id, outcome?.bulletinId ?? ''])) await agrees(incident, order);
  });

  // «Un borrador recuperado que nadie publicó se descarta solo»: what a person saves in it at that moment goes with it to the history.
  it.each<readonly [string, (id: string) => Promise<unknown>, object]>([
    ['publishes it', async (bulletinId) => (await new PublishBulletin(deps).execute({ actor, bulletinId, version: 2 })).unwrap(), { version: 3, title: 'No se puede ingresar', discarded: null }],
    ['saves it', (id) => somebody(id, (bulletin) => bulletin.changeDraft({ ...written(), title: 'Lentitud' }, known)), { version: 4, title: 'Lentitud', discarded: { by: null } }],
    ['discards it', async (bulletinId) => (await new DiscardBulletinDraft(deps).execute({ actor, bulletinId, version: 2 })).unwrap(), { version: 3, discarded: { by: ADA } }],
  ])('loses nothing of a person who %s when the day of the draft comes', async (_, does, left) => {
    const id = await prepared('a');
    await somebody(id, (bulletin) => bulletin.changeDraft(written(), known));
    await work(await arrives('closed', 'a', []));
    clock.advance({ minutes: 24 * 60 });
    const discarding = new DiscardRecoveredDraft({ ...working, bulletins: interrupted(bulletins, 'save', () => does(id)) });
    expect((await discarding.execute({ tenantId: TEST_TENANT_ID, bulletinId: id })).isOk()).toBe(true);
    expect(await read(id)).toMatchObject(left);
  });

  it.each<readonly [string, (id: string, version: number) => Promise<{ isOk(): boolean }>]>([
    ['saves it', (bulletinId, version) => new ChangeBulletinDraft(deps).execute({ actor, bulletinId, version, draft: written() })],
    ['publishes it', (bulletinId, version) => new PublishBulletin(deps).execute({ actor, bulletinId, version })],
    ['discards it', (bulletinId, version) => new DiscardBulletinDraft(deps).execute({ actor, bulletinId, version })],
  ])('never makes a person who %s start again once they had saved it, and every alert is where its signal says', async (_, does) => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await prepared(`a${round}`);
      (await new ChangeBulletinDraft(deps).execute({ actor, bulletinId: id, version: 1, draft: written() })).unwrap();
      const second = await arrives('fired', `b${round}`, ['auth-api']);
      const [, done] = await Promise.all([work(second), does(id, 2)]);
      const outcome = await outcomeOf(second);
      expect([done.isOk(), outcome?.did], `round ${round}`).toEqual([true, outcome?.bulletinId === id ? 'JOINED' : 'DRAFTED']);
      for (const incident of new Set([id, outcome?.bulletinId ?? ''])) await agrees(incident, `round ${round}`);
      await wipe();
    }
  });

  // Both write what is known of its alerts.
  it.each(['before', 'after'])('keeps what a person ignores and the alert that joins at that moment: the signal commits %s it', async (order) => {
    const id = await prepared('a');
    (await new ChangeBulletinDraft(deps).execute({ actor, bulletinId: id, version: 1, draft: written() })).unwrap();
    await work(await arrives('fired', 'b', ['auth-and-billing']));
    const third = await arrives('fired', 'c', ['auth-and-billing']);
    const ignore = (over: Partial<BulletinWritingDeps> = {}) => new IgnoreSuggestedComponent({ ...deps, ...over }).execute({ actor, bulletinId: id, componentId: components.billing });
    if (order === 'before') expect((await ignore({ alerted: interrupted(bulletins, 'keepAlerts', () => work(third)) })).isOk()).toBe(true);
    else await work(third, { bulletins: interrupted(bulletins, 'keepAlerts', () => ignore()) });
    expect((await bulletins.alertsOf([id])).get(id)).toMatchObject({ total: 3, active: 3, ignored: [components.billing] });
  });

  it('keeps every alert, and that what a person takes out is not part of it, when both happen at once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await prepared(`a${round}`);
      (await new ChangeBulletinDraft(deps).execute({ actor, bulletinId: id, version: 1, draft: both() })).unwrap();
      await work(await arrives('fired', `b${round}`, ['auth-and-billing']));
      const third = await arrives('fired', `c${round}`, ['auth-and-billing']);
      const [, saved] = await Promise.all([work(third), new ChangeBulletinDraft(deps).execute({ actor, bulletinId: id, version: 2, draft: written() })]);
      expect([saved.isOk(), (await bulletins.alertsOf([id])).get(id)?.ignored], `round ${round}`).toEqual([true, [components.billing]]);
      await agrees(id, `round ${round}`);
      await wipe();
    }
  });

  // ADR-0173 §3: a draft that names a component nobody knows cannot be read by anybody.
  it('never leaves a draft naming a component that is deleted at that moment', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const componentId = await component(`Raced ${round}`);
      await maps(`raced-${round}`, [componentId]);
      const signalId = await arrives('fired', `a${round}`, [`raced-${round}`]);
      const [, deleted] = await Promise.all([work(signalId), new DeleteServiceComponent(administering).execute({ actor, componentId })]);
      const named = (await read((await outcomeOf(signalId))?.bulletinId ?? '')).components.map((c) => c.componentId);
      const catalog = (await working.catalogs.findToName(TEST_TENANT_ID)).unwrap();
      expect([deleted.isOk(), named.filter((one) => catalog.describe(one) === undefined)], `round ${round}`).toEqual([true, []]);
      await wipe();
    }
  });
});
