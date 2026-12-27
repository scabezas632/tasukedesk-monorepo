import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryMonitoredServiceStore } from '../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { IncidentDraftInput } from '../../domain/bulletin.js';
import { withIgnored } from '../../domain/incident-alerts.js';
import { MonitoredService } from '../../domain/monitored-service.js';
import { receivedSignal } from '../../domain/monitoring-signal.js';
import type { SignalOutcome } from '../../domain/monitoring-signal.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import { ANNOUNCE_DRAFT_TASK } from '../announce-draft.js';
import { BulletinPolicy } from '../bulletin.policy.js';
import { JoinDrafts } from '../joined-drafts.js';
import { MAX_PREPARED_DRAFTS, ProcessMonitoringSignal } from '../process-monitoring-signal.js';
import { DISCARD_RECOVERED_DRAFT_TASK, DiscardRecoveredDraft } from '../recovered-drafts.js';

const [ADA, NEW_RELIC, GRAFANA, SYSTEM, SIGN_IN, ONSITE, BILLING, OLD] = ['f1', 'a1', 'a2', 'b1', 'c1', 'c2', 'c3', 'c4'].map((end) => `019a0000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string, string, string, string];
const person: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const known = { component: () => true, company: () => true };
const DAY = 24 * 3_600_000;

describe('what a signal does (ADR-0173 §6)', () => {
  let clock: FakeClock;
  let bulletins: InMemoryBulletinStore;
  let alerts: InMemoryMonitoringAlertStore;
  let monitoring: InMemoryMonitoringStore;
  let services: InMemoryMonitoredServiceStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let contexts: DefaultDomainContextFactory;
  let scheduler: InMemoryScheduler;

  beforeEach(async () => {
    clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    [bulletins, alerts, monitoring, services, catalogs] = [new InMemoryBulletinStore(), new InMemoryMonitoringAlertStore(), new InMemoryMonitoringStore(), new InMemoryMonitoredServiceStore(), new InMemoryServiceCatalogRepository()];
    const component = (id: string, name: string, archived = false) => ({ id, name, description: null, groupId: SYSTEM, visibility: null, archived });
    await catalogs.save(
      ServiceCatalog.fromSnapshot({
        id: TEST_TENANT_ID,
        version: 0,
        groups: [{ id: SYSTEM, name: 'iBuilder', visibility: { kind: 'ALL' }, archived: false }],
        components: [component(SIGN_IN, 'Ingreso'), component(ONSITE, 'App Onsite'), component(BILLING, 'Facturación'), component(OLD, 'Antiguo', true)],
      }),
    );
    for (const [name, componentIds] of [['auth-api', [SIGN_IN, ONSITE]], ['payments-api', [BILLING]], ['old-api', [OLD]]] as const) await maps(name, componentIds);
  });

  const ctx = (actor: ActorRef = person): DomainContext => contexts.create({ actor });
  /** Somebody says in the table what a service affects. */
  async function maps(name: string, componentIds: readonly string[]): Promise<void> {
    const [service] = await services.findByNames([name]);
    if (service === undefined) return void (await services.save(MonitoredService.add({ name, componentIds }, () => true, ctx()).unwrap()));
    service.assign(componentIds, () => true, ctx()).unwrap();
    await services.save(service);
  }
  const work = (signalId: string) =>
    new ProcessMonitoringSignal({ signals: monitoring.signals, services, catalogs, alerts, bulletins, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({ tenantId: TEST_TENANT_ID, signalId });
  /** A signal arrives and its work is done. Answers its id. */
  const arrives = async (word: string, names: readonly string[], { alert = 'issue-1', connectionId = NEW_RELIC } = {}): Promise<string> => {
    const said = { alert: { hash: Buffer.from(alert).toString('hex').padEnd(64, '0'), shown: alert }, word, services: names };
    const signal = receivedSignal(connectionId, said, ctx({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId }));
    await monitoring.signals.record(signal);
    await work(signal.id);
    return signal.id;
  };
  const outcomeOf = async (signalId: string): Promise<SignalOutcome | null> => (await monitoring.signals.find(signalId)).unwrap().outcome;
  type From = { readonly alert?: string; readonly connectionId?: string };
  const fires = async (names: readonly string[] = ['auth-api'], from: From = {}) => outcomeOf(await arrives('ACTIVATED', names, from));
  const recovers = async (from: From = {}) => outcomeOf(await arrives('CLOSED', [], from));
  /** The incident an alert went to. */
  const incidentOf = async (names?: readonly string[], from?: From): Promise<string> => (await fires(names, from))?.bulletinId ?? '';
  const read = async (id: string) => (await bulletins.findById(id)).unwrap().toSnapshot();
  const alertsOf = async (id: string) => (await bulletins.alertsOf([id])).get(id);
  /** Somebody changes a bulletin, as the panel does. */
  const somebody = async (id: string, does: (bulletin: Bulletin) => Result<void, unknown>): Promise<void> => {
    const bulletin = (await bulletins.findById(id)).unwrap();
    expect(does(bulletin).isOk()).toBe(true);
    expect((await bulletins.save(bulletin)).isOk()).toBe(true);
  };
  const input = (componentIds: readonly string[], over: Partial<IncidentDraftInput> = {}): IncidentDraftInput => ({
    ...{ kind: 'INCIDENT', title: 'No se puede ingresar', components: componentIds.map((componentId) => ({ componentId, impact: 'DOWN' as const })), audience: { kind: 'ALL' } },
    ...{ startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.', ...over },
  });
  const drafts = async (componentIds: readonly string[]): Promise<string> => {
    const bulletin = Bulletin.draft(input(componentIds), known, ctx()).unwrap();
    await bulletins.save(bulletin);
    return bulletin.id;
  };
  const publishes = async (componentIds: readonly string[]): Promise<string> => {
    const id = await drafts(componentIds);
    await somebody(id, (bulletin) => bulletin.publish(known.component, ctx()));
    return id;
  };
  /** Somebody says that those drafts are part of an incident. */
  const joins = async (id: string, ...goes: readonly string[]): Promise<void> => {
    const join = new JoinDrafts({ bulletins, alerted: bulletins, alerts, services, catalogs, scheduler, policy: new BulletinPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts });
    const drafts = await Promise.all(goes.map(async (gone) => ({ id: gone, version: (await read(gone)).version })));
    expect((await join.execute({ actor: person, bulletinId: id, drafts })).isOk()).toBe(true);
  };
  const tasksOf = (type: string) => scheduler.pending().filter((task) => task.type === type);
  const did = (what: SignalOutcome['did'], bulletinId: string | null = null, left: number | null = null): SignalOutcome => ({ did: what, bulletinId, left });

  describe('an alert that fires', () => {
    it('prepares a draft with what is known, and nothing that the alert does not know', async () => {
      const firedAt = clock.now();
      const id = await incidentOf(['auth-api', 'unknown-api']);
      expect(await read(id)).toMatchObject({
        ...{ kind: 'INCIDENT', title: 'Problemas en Ingreso y App Onsite', components: [{ componentId: SIGN_IN, impact: null }, { componentId: ONSITE, impact: null }], audience: { kind: 'ALL' } },
        ...{ startedAt: firedAt, draft: { stage: 'INVESTIGATING', text: 'Algunas personas pueden tener problemas con Ingreso y App Onsite. Estamos revisando y avisaremos aquí.' }, createdBy: null, untouched: true, publishedAt: null },
      });
      expect(await alertsOf(id)).toEqual({ connectionIds: [NEW_RELIC], services: ['auth-api', 'unknown-api'].map((name) => ({ name, since: firedAt })), total: 1, active: 1, firstFiredAt: firedAt, lastRecoveredAt: null, ignored: [] });
      expect([await alerts.of(id, 10), bulletins.outbox]).toEqual([[expect.objectContaining({ connectionId: NEW_RELIC, bulletinId: id, services: ['auth-api', 'unknown-api'], times: 1, recoveredAt: null })], []]);
    });

    // «Un servicio sin asignar no se pierde.»
    it.each([['nobody said what its service affects', 'legacy-sync'], ['what it affects is not offered any more', 'old-api']])('prepares one without a component, a title nor a message when %s', async (_, name) => {
      const id = await incidentOf([name]);
      expect(await read(id)).toMatchObject({ title: '', components: [], draft: { text: '' }, createdBy: null });
    });

    it('counts its repetitions, and prepares no other draft', async () => {
      const id = await incidentOf();
      clock.advance({ minutes: 5 });
      expect([await fires(), await fires()]).toEqual([did('REPEATED', id), did('REPEATED', id)]);
      expect([await alerts.of(id, 10), await bulletins.countDrafts('MONITORING')]).toEqual([[expect.objectContaining({ times: 3, lastFiredAt: clock.now() })], 1]);
      expect(await alertsOf(id)).toMatchObject({ total: 1, active: 1 });
    });

    it('is another alert when another connection sends the same identifier', async () => {
      const id = await incidentOf();
      expect(await fires(['auth-api'], { connectionId: GRAFANA })).toEqual(did('JOINED', id));
      expect(await alertsOf(id)).toMatchObject({ connectionIds: [NEW_RELIC, GRAFANA], total: 2, active: 2 });
    });

    it('joins the newest open incident that names a component of it, whoever wrote it', async () => {
      const [older, newer] = [await publishes([SIGN_IN]), await drafts([ONSITE, BILLING])];
      expect(await fires()).toEqual(did('JOINED', newer));
      await somebody(newer, (bulletin) => bulletin.discard(ctx()));
      expect(await fires(['auth-api'], { alert: 'issue-2' })).toEqual(did('JOINED', older));
      expect(await alertsOf(older)).toMatchObject({ total: 1, active: 1 });
    });

    it('joins neither a maintenance nor what is over', async () => {
      const over = await publishes([SIGN_IN]);
      await somebody(over, (bulletin) => bulletin.post({ stage: 'RESOLVED', text: 'Listo.' }, ctx()));
      const discarded = await drafts([SIGN_IN]);
      await somebody(discarded, (bulletin) => bulletin.discard(ctx()));
      const hours = { startsAt: clock.now(), endsAt: new Date(clock.now().getTime() + 3_600_000), visibleFrom: null };
      const maintenance = Bulletin.draft({ kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: SIGN_IN }], audience: { kind: 'ALL' }, schedule: hours, text: 'x' }, known, ctx()).unwrap();
      maintenance.publish(known.component, ctx()).unwrap();
      await bulletins.save(maintenance);
      expect(await fires()).toMatchObject({ did: 'DRAFTED' });
    });

    it('joins the draft of its service while nobody said what it affects', async () => {
      const id = await incidentOf(['legacy-sync']);
      expect(await fires(['Legacy-Sync'], { alert: 'issue-2' })).toEqual(did('JOINED', id));
      expect(await fires(['other-sync'], { alert: 'issue-3' })).toMatchObject({ did: 'DRAFTED' });
    });

    // Whoever has it open sees what it says now before they save over it.
    it('keeps the draft that nobody saved up to date, and moves its version when its components, its title or its message change, and only then', async () => {
      const id = await incidentOf(['legacy-sync']);
      const before = await read(id);
      await maps('legacy-sync', [BILLING]);
      clock.advance({ minutes: 5 });
      expect(await fires(['legacy-sync'])).toEqual(did('REPEATED', id)); // the table says it now
      expect(await fires(['auth-api', 'legacy-sync'], { alert: 'issue-2' })).toEqual(did('JOINED', id));
      const now = {
        ...{ ...before, version: before.version + 2, title: 'Problemas en Facturación, Ingreso y App Onsite', components: [BILLING, SIGN_IN, ONSITE].map((componentId) => ({ componentId, impact: null })) },
        draft: { stage: 'INVESTIGATING', text: 'Algunas personas pueden tener problemas con Facturación, Ingreso y App Onsite. Estamos revisando y avisaremos aquí.' },
      };
      expect(await read(id)).toEqual(now);
      expect([await fires(['auth-api'], { alert: 'issue-2' }), await fires(['auth-api'], { alert: 'issue-3' }), await recovers()]).toEqual([did('REPEATED', id), did('JOINED', id), did('RECOVERED', id, 2)]);
      expect(await read(id)).toEqual(now);
    });

    it('forgets no component of that draft when an alert that names none joins it', async () => {
      const id = await incidentOf(['auth-api', 'legacy-sync']);
      expect(await fires(['legacy-sync'], { alert: 'issue-2' })).toEqual(did('JOINED', id));
      expect((await read(id)).components.map((c) => c.componentId)).toEqual([SIGN_IN, ONSITE]);
    });

    it('does not bring back to that draft what a person said that is not part of it', async () => {
      const id = await incidentOf();
      await maps('auth-api', [SIGN_IN, ONSITE, BILLING]);
      await bulletins.keepAlerts(id, withIgnored((await alertsOf(id))!, [BILLING]));
      const before = await read(id);
      expect([await fires(), await fires(['payments-api', 'auth-api'], { alert: 'issue-2' }), await read(id)]).toEqual([did('REPEATED', id), did('JOINED', id), before]);
    });

    it('writes nothing in what a person wrote, nor in what the customers see', async () => {
      const [saved, mine, open] = [await incidentOf(['auth-api']), await drafts([BILLING]), ''];
      await somebody(saved, (bulletin) => bulletin.changeDraft(input([SIGN_IN]), known));
      const before = [await read(saved), await read(mine)];
      await maps('auth-api', [SIGN_IN, ONSITE, BILLING]);
      expect([await fires(), await fires(['payments-api'], { alert: 'issue-2' }), open]).toEqual([did('REPEATED', saved), did('JOINED', mine), '']);
      expect([await read(saved), await read(mine)]).toEqual(before);
      await somebody(saved, (bulletin) => bulletin.publish(known.component, ctx()));
      const told = await read(saved);
      expect([await fires(), await read(saved)]).toEqual([did('REPEATED', saved), told]);
    });

    // «groupKey nombra al grupo de alertas y no a cada caída, así que después de cerrarlo una señal nueva abre otro borrador.»
    it('prepares another draft once its incident was closed', async () => {
      const id = await incidentOf();
      await somebody(id, (bulletin) => bulletin.changeDraft(input([SIGN_IN]), known));
      await somebody(id, (bulletin) => bulletin.publish(known.component, ctx()));
      await somebody(id, (bulletin) => bulletin.post({ stage: 'RESOLVED', text: 'Listo.' }, ctx()));
      const again = await fires();
      expect(again).toMatchObject({ did: 'DRAFTED' });
      expect([again?.bulletinId === id, (await alerts.of(id, 10)).length, (await alerts.of(again?.bulletinId ?? '', 10)).length]).toEqual([false, 1, 1]);
    });

    it('has no room for more than so many drafts that nobody published, and says so', async () => {
      const ids: string[] = [];
      for (let i = 0; i < MAX_PREPARED_DRAFTS; i += 1) ids.push(await incidentOf([`service-${i}`], { alert: `issue-${i}` }));
      for (let i = 0; i < 3; i += 1) await drafts([BILLING]);
      expect(await fires(['one-more'], { alert: 'one-more' })).toEqual(did('NO_ROOM'));
      expect([await bulletins.countDrafts('MONITORING'), (await alerts.latest(NEW_RELIC, Buffer.from('one-more').toString('hex').padEnd(64, '0'))).isNone()]).toEqual([MAX_PREPARED_DRAFTS, true]);
      expect(await fires(['service-0'], { alert: 'issue-0' })).toEqual(did('REPEATED', ids[0])); // what is there goes on
      await somebody(ids[1] ?? '', (bulletin) => bulletin.discard(ctx()));
      expect(await fires(['one-more'], { alert: 'one-more' })).toMatchObject({ did: 'DRAFTED' }); // it was repeated, and now there is
    });
  });

  // «Descartar un borrador calla sus alertas, que siguen activas.»
  describe('an alert whose draft was discarded', () => {
    const discarded = async (): Promise<string> => {
      const id = await incidentOf();
      await somebody(id, (bulletin) => bulletin.discard(ctx()));
      return id;
    };

    it('prepares no other while it goes on', async () => {
      const id = await discarded();
      for (let day = 0; day < 3; day += 1) {
        clock.advance({ minutes: 23 * 60 });
        expect(await fires()).toEqual(did('SILENCED', id));
      }
      expect([await bulletins.countDrafts('MONITORING'), (await alerts.of(id, 10))[0]?.times]).toEqual([0, 4]);
    });

    it('changes nothing of the draft that was discarded, whatever it brings by then', async () => {
      const id = await discarded();
      const kept = await read(id);
      await maps('auth-api', [SIGN_IN, ONSITE, BILLING]);
      expect(await fires(['auth-api', 'payments-api'])).toEqual(did('SILENCED', id));
      expect(await read(id)).toEqual(kept);
    });

    it('prepares another once it recovered and fires again', async () => {
      const id = await discarded();
      expect([await recovers(), await alertsOf(id)]).toEqual([did('SILENCED', id), expect.objectContaining({ active: 0, lastRecoveredAt: clock.now() })]);
      expect(await fires()).toMatchObject({ did: 'DRAFTED' });
    });

    it('prepares another after a day without repeating itself, and not a moment before', async () => {
      const id = await discarded();
      clock.advance({ milliseconds: DAY - 1 });
      expect(await fires()).toEqual(did('SILENCED', id));
      clock.advance({ milliseconds: DAY });
      expect(await fires()).toMatchObject({ did: 'DRAFTED' });
    });

    it('does not silence the others', async () => {
      await discarded();
      expect(await fires(['auth-api'], { alert: 'issue-2' })).toMatchObject({ did: 'DRAFTED' });
    });
  });

  describe('an alert that recovers', () => {
    it('is marked in its incident, which says how many are still active, and is counted once', async () => {
      const id = await incidentOf();
      await fires(['auth-api'], { alert: 'issue-2' });
      clock.advance({ minutes: 10 });
      const at = clock.now();
      expect(await recovers()).toEqual(did('RECOVERED', id, 1));
      clock.advance({ minutes: 1 });
      expect(await recovers()).toEqual(did('RECOVERED', id, 1));
      expect(await alertsOf(id)).toMatchObject({ total: 2, active: 1, lastRecoveredAt: at });
      expect(await recovers({ alert: 'issue-2' })).toEqual(did('RECOVERED', id, 0));
      expect((await alerts.of(id, 10)).map(({ recoveredAt }) => recoveredAt)).toEqual([clock.now(), at]);
    });

    // «Con todas recuperadas: … el publicado sugiere «En observación».»
    it('suggests to watch a published incident when it was the last one active, once, and tells the customers nothing', async () => {
      const id = await publishes([SIGN_IN]);
      await fires();
      await fires(['auth-api'], { alert: 'issue-2' });
      const [told, published] = [await read(id), bulletins.outbox.length];
      expect([await recovers(), await recovers({ alert: 'issue-2' }), await recovers()]).toEqual([did('RECOVERED', id, 1), did('SUGGESTED_MONITORING', id, 0), did('RECOVERED', id, 0)]);
      expect([await read(id), bulletins.outbox.length]).toEqual([told, published]);
    });

    it('suggests nothing for one that is being watched already, nor for a draft', async () => {
      const [id, draft] = [await publishes([SIGN_IN]), await incidentOf(['payments-api'], { alert: 'issue-2' })];
      await fires();
      await somebody(id, (bulletin) => bulletin.post({ stage: 'MONITORING', text: 'Ya funciona.' }, ctx()));
      expect([await recovers(), await recovers({ alert: 'issue-2' })]).toEqual([did('RECOVERED', id, 0), did('RECOVERED', draft, 0)]);
    });

    it('is active again in the same incident when it fires again before it is closed', async () => {
      const id = await incidentOf();
      await recovers();
      expect([await fires(), await alertsOf(id)]).toEqual([did('REPEATED', id), expect.objectContaining({ total: 1, active: 1 })]);
    });

    it('does nothing without an open incident', async () => {
      expect(await recovers()).toEqual(did('NOTHING'));
      const id = await incidentOf();
      expect([await recovers({ alert: 'issue-2' }), await recovers({ connectionId: GRAFANA })]).toEqual([did('NOTHING'), did('NOTHING')]);
      await somebody(id, (bulletin) => bulletin.changeDraft(input([SIGN_IN]), known));
      await somebody(id, (bulletin) => bulletin.publish(known.component, ctx()));
      await somebody(id, (bulletin) => bulletin.post({ stage: 'RESOLVED', text: 'Listo.' }, ctx()));
      const [before, told] = [await alertsOf(id), await read(id)];
      expect([await recovers(), await alertsOf(id), await read(id)]).toEqual([did('NOTHING'), before, told]);
    });
  });

  // «Crea un borrador y avisa a quien publica.»
  describe('who publishes is told', () => {
    /** Of which drafts, and since when. */
    const told = () => tasksOf(ANNOUNCE_DRAFT_TASK).map(({ payload, runAt }) => [payload, runAt.toISOString()]);
    const that = (bulletinId: string, at: Date) => [{ bulletinId, since: at.toISOString() }, at.toISOString()];

    it('once, that an alert left a draft: neither its repetitions nor the alerts that join it are news', async () => {
      const [id, at] = [await incidentOf(), clock.now()];
      clock.advance({ minutes: 90 });
      await fires();
      await fires(['auth-api'], { alert: 'issue-2' });
      expect(told()).toEqual([that(id, at)]);
    });

    it('that the first alert joined a draft somebody wrote, and never of a published incident', async () => {
      const [mine, open] = [await drafts([SIGN_IN]), await publishes([BILLING])];
      expect([await fires(), await fires(['payments-api'], { alert: 'issue-2' })]).toEqual([did('JOINED', mine), did('JOINED', open)]);
      expect(told()).toEqual([that(mine, clock.now())]);
    });

    it('again when it fails after an hour with all of its alerts recovered, and not before', async () => {
      const [id, first] = [await incidentOf(), clock.now()];
      await recovers();
      clock.advance({ minutes: 59 });
      await fires();
      await recovers();
      clock.advance({ minutes: 60 });
      await fires(['auth-api'], { alert: 'issue-2' });
      expect(told()).toEqual([that(id, first), that(id, clock.now())]);
    });

    it('nothing of an alert that somebody silenced', async () => {
      const id = await incidentOf();
      await somebody(id, (bulletin) => bulletin.discard(ctx()));
      expect([await fires(), told().length]).toEqual([did('SILENCED', id), 1]);
    });
  });

  // «Un borrador recuperado que nadie publicó se descarta solo a las 24 horas y queda en el historial.»
  describe('a draft whose alerts recovered', () => {
    const passes = (hours: number) => clock.advance({ minutes: hours * 60 });
    /** Runs the tasks whose hour came. They stay there: a worker that dies after one leaves it to be done again. */
    const discardWhatIsDue = async () => {
      const discard = new DiscardRecoveredDraft({ bulletins, unitOfWork: new InMemoryUnitOfWork(), contexts });
      for (const { payload, runAt } of tasksOf(DISCARD_RECOVERED_DRAFT_TASK)) if (runAt <= clock.now()) expect((await discard.execute({ tenantId: TEST_TENANT_ID, bulletinId: String(payload['bulletinId']) })).isOk()).toBe(true);
    };

    it('is discarded by itself a day after the last of them did, never before, and stays in the history', async () => {
      const id = await incidentOf();
      await fires(['auth-api'], { alert: 'issue-2' });
      await recovers();
      passes(1);
      await recovers({ alert: 'issue-2' });
      clock.advance({ milliseconds: DAY - 1 });
      await discardWhatIsDue();
      expect((await read(id)).discarded).toBeNull();
      clock.advance({ milliseconds: 1 });
      for (let twice = 0; twice < 2; twice += 1) await discardWhatIsDue();
      expect((await read(id)).discarded).toEqual({ at: clock.now(), by: null, into: null });
      expect(bulletins.outbox).toEqual([]);
    });

    it('stays while one of them is active, and a day more after each recovery', async () => {
      const id = await incidentOf();
      await recovers();
      passes(23);
      await fires();
      passes(1);
      await discardWhatIsDue();
      expect((await read(id)).discarded).toBeNull();
      await recovers();
      passes(23);
      await discardWhatIsDue();
      expect((await read(id)).discarded).toBeNull();
      passes(1);
      await discardWhatIsDue();
      expect((await read(id)).discarded).not.toBeNull();
    });

    it('is discarded by itself also when a person saved it, but neither once they published it nor when they wrote it', async () => {
      const [saved, published, mine] = [await incidentOf(), await incidentOf(['payments-api'], { alert: 'issue-2' }), await drafts([])];
      for (const [id, componentId] of [[saved, SIGN_IN], [published, BILLING]] as const) await somebody(id, (bulletin) => bulletin.changeDraft(input([componentId]), known));
      await somebody(published, (bulletin) => bulletin.publish(known.component, ctx()));
      await bulletins.keepAlerts(mine, (await alertsOf(saved))!);
      await recovers();
      await recovers({ alert: 'issue-2' });
      passes(24);
      await discardWhatIsDue();
      expect((await read(saved)).discarded).toEqual({ at: clock.now(), by: null, into: null });
      expect([(await read(published)).discarded, (await read(mine)).discarded, tasksOf(DISCARD_RECOVERED_DRAFT_TASK).length]).toEqual([null, null, 1]);
    });

    it('does nothing for a draft that is not there or that a person discarded', async () => {
      const id = await incidentOf();
      await recovers();
      await somebody(id, (bulletin) => bulletin.discard(ctx()));
      const { discarded } = await read(id);
      passes(24);
      await discardWhatIsDue();
      expect((await read(id)).discarded).toEqual(discarded);
      const discard = new DiscardRecoveredDraft({ bulletins, unitOfWork: new InMemoryUnitOfWork(), contexts });
      expect((await discard.execute({ tenantId: TEST_TENANT_ID, bulletinId: SYSTEM })).isOk()).toBe(true);
    });
  });

  it('goes to the incident that its draft was joined to, whatever it says, and so does another of the same component', async () => {
    const [stays, gone] = [await incidentOf(), await incidentOf(['payments-api'], { alert: 'issue-2' })];
    await joins(stays, gone);
    expect(await fires(['payments-api'], { alert: 'issue-2' })).toEqual(did('REPEATED', stays));
    expect(await fires(['payments-api'], { alert: 'issue-3' })).toEqual(did('JOINED', stays));
    expect([await recovers({ alert: 'issue-2' }), await recovers({ alert: 'issue-3' }), await recovers()]).toEqual([did('RECOVERED', stays, 2), did('RECOVERED', stays, 1), did('RECOVERED', stays, 0)]);
    expect([await alertsOf(gone), (await alertsOf(stays))?.total]).toEqual([undefined, 3]);
  });

  // A tool gives a new identifier to each failure: the customers already know of it.
  it('goes to the published incident that its draft was joined to also as another alert, until a person says that what it affects is not part of it', async () => {
    const [open, gone] = [await publishes([SIGN_IN]), await incidentOf(['payments-api'])];
    await joins(open, gone);
    expect(await fires(['payments-api'], { alert: 'issue-2' })).toEqual(did('JOINED', open));
    await bulletins.keepAlerts(open, withIgnored((await alertsOf(open))!, [BILLING]));
    expect(await fires(['payments-api'], { alert: 'issue-3' })).toMatchObject({ did: 'DRAFTED' });
  });

  // A worker that dies after its work leaves it to be done again.
  it('does what a signal says once, however many times its work is done', async () => {
    const signals = [await arrives('ACTIVATED', ['auth-api']), await arrives('ACTIVATED', ['auth-api']), await arrives('CLOSED', []), await arrives('ACTIVATED', ['auth-api'])];
    const [{ id } = { id: '' }] = await bulletins.openIncidents();
    const state = async () => [await read(id), await alertsOf(id), await alerts.of(id, 10), await Promise.all(signals.map(outcomeOf)), await bulletins.countDrafts('MONITORING')];
    const before = await state();
    for (const signal of [...signals].reverse()) await work(signal);
    expect(await state()).toEqual(before);
    await work('019a0000-0000-7000-8000-0000000000e1'); // one that was forgotten
  });

  it('knows of the alerts of each incident what they say themselves, whatever comes and in whatever order', async () => {
    let [seed, joined] = [7, 0];
    const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const pick = <T>(...options: readonly T[]): T => options[random(options.length)] as T;
    const times = (dates: readonly (Date | null)[]) => dates.map((date) => date?.getTime() ?? 0);
    for (let i = 0; i < 400; i += 1) {
      clock.advance({ minutes: random(40) });
      const from = { alert: `issue-${random(6)}`, connectionId: pick(NEW_RELIC, GRAFANA) };
      await arrives(pick('ACTIVATED', 'ACTIVATED', 'CLOSED'), pick(['auth-api'], ['auth-api', 'sessions'], ['SESSIONS'], ['payments-api']), from);
      const [newest, another] = await bulletins.openIncidents();
      if (random(12) === 0 && newest !== undefined) await somebody(newest.id, (bulletin) => bulletin.discard(ctx()));
      else if (random(6) === 0 && newest !== undefined && another !== undefined) {
        await joins(another.id, newest.id);
        joined += 1;
      }
      for (const { id, services: named } of await bulletins.openIncidents()) {
        const [summary, own] = [await alertsOf(id), await alerts.of(id, 1000)];
        const active = own.filter(({ recoveredAt }) => recoveredAt === null).length;
        expect(summary, `signal ${i}`).toMatchObject({ total: own.length, active, firstFiredAt: new Date(Math.min(...times(own.map((one) => one.firstFiredAt)))) });
        if (active === 0) expect(summary?.lastRecoveredAt?.getTime()).toBe(Math.max(...times(own.map((one) => one.recoveredAt))));
        expect(new Set(named.map((name) => name.toLowerCase()))).toEqual(new Set(own.flatMap((one) => one.services.map((name) => name.toLowerCase()))));
        expect(new Set(summary?.connectionIds)).toEqual(new Set(own.map((one) => one.connectionId)));
      }
    }
    expect([(await bulletins.countPast('DISCARDED')) > 5, joined > 5]).toEqual([true, true]);
  });
});
