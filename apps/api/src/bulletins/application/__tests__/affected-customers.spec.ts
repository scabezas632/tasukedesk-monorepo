import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryBulletinCustomers } from '../../../../test/in-memory/in-memory-bulletin-customers.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryBulletinTickets } from '../../../../test/in-memory/in-memory-bulletin-tickets.js';
import { InMemoryMonitoredServiceStore } from '../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryStatusPagesRepository } from '../../../../test/in-memory/in-memory-status-pages.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetDirectory } from '../../../../test/in-memory/in-memory-widget-directory.js';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { FROZEN_PERSON } from '../../../shared/kernel/frozen-data.js';
import { Err } from '../../../shared/kernel/result.js';
import { BulletinClosedError, BulletinNotAllowedError, BulletinNotAnIncidentError, BulletinNotFoundError } from '../../domain/bulletin.errors.js';
import type { BulletinDraftInput, BulletinStage } from '../../domain/bulletin.js';
import { FORGET_AFFECTED_TASK, ForgetAffected, ListAffectedCustomers, MarkAffected } from '../affected-customers.js';
import { GetBulletin, ListBulletins, ListPastBulletins } from '../bulletin-reading.js';
import type { BulletinReadingDeps } from '../bulletin-reading.js';
import { CorrectBulletinUpdate, CreateBulletinDraft, PostBulletinUpdate, PublishBulletin } from '../bulletin-writing.js';
import type { BulletinWritingDeps } from '../bulletin-writing.js';
import { BulletinPolicy } from '../bulletin.policy.js';
import { ListCustomerBulletins } from '../customer-bulletins.js';
import { CreateServiceComponent } from '../service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../service-catalog.policy.js';

type Customer = Extract<ActorRef, { type: 'CONTACT' }>;
const id = (suffix: string): string => `019a0000-0000-7000-8000-0000000000${suffix}`;
const [DESK, BUILDER, NORTH, NOTHING] = [id('a1'), id('a2'), id('e1'), id('ff')];
const [ANA, BETO, CARLA] = [id('c1'), id('c2'), id('c3')];
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id('f1'), tenantAdmin: false, memberships: [], teamIds: [], ...over });
const publisher = agent({ bulletinPublisher: true });
const helpDesk = agent({ agentId: id('f2'), memberships: [{ productId: DESK, role: 'AGENT' }] });
const privacyDesk = officer(helpDesk);
const customer = (contactId: string, productId = DESK): Customer => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const DAY = 24 * 3600;

/** ADR-0173 §4, §9, §10: «Me pasa lo mismo», from the customer who says it to the day it is forgotten. */
describe('the customers an incident happens to', () => {
  let clock: FakeClock;
  let store: InMemoryBulletinStore;
  let scheduler: InMemoryScheduler;
  let customers: InMemoryBulletinCustomers;
  let deps: BulletinWritingDeps & BulletinReadingDeps;
  let login: string;
  let agile: string;

  beforeEach(async () => {
    clock = new FakeClock();
    store = new InMemoryBulletinStore();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    customers = new InMemoryBulletinCustomers([
      { id: ANA, displayName: 'Ana Pérez', companyId: NORTH, knownIn: [DESK] },
      { id: BETO, displayName: 'Beto Soto', companyId: null, knownIn: [DESK, BUILDER] },
      { id: CARLA, displayName: 'Carla Rojas', companyId: NORTH, knownIn: [BUILDER] },
    ]);
    const shared = {
      bulletins: store,
      reader: store,
      catalogs: new InMemoryServiceCatalogRepository(),
      pages: new InMemoryStatusPagesRepository(),
      widgets: new InMemoryWidgetDirectory([{ kind: 'PRODUCT', id: DESK, name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'] }, { kind: 'PRODUCT', id: BUILDER, name: 'Agilice', products: ['Agilice'] }]),
      agents: { displayNamesOf: () => Promise.resolve(new Map<string, string>()) },
      companies: new InMemoryBulletinCompanies([{ id: NORTH, name: 'Constructora Norte' }]),
      customers,
      tickets: new InMemoryBulletinTickets(),
      products: { namesOf: () => Promise.resolve(new Map<string, string>()) },
      helpDesk: { productsOf: (actor: ActorRef) => Promise.resolve([helpDesk, privacyDesk].includes(actor) ? [DESK] : []) },
      ...{ alerted: store, alerts: new InMemoryMonitoringAlertStore(), services: new InMemoryMonitoredServiceStore(), connections: new InMemoryMonitoringStore() },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      scheduler,
    };
    deps = { ...shared, policy: new BulletinPolicy() };
    const catalog = new CreateServiceComponent({ ...shared, policy: new ServiceCatalogPolicy() });
    const component = async (name: string, productId: string) =>
      (await catalog.execute({ actor: agent({ tenantAdmin: true }), name, visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: productId }] } })).unwrap().componentId;
    [login, agile] = [await component('Ingreso', DESK), await component('Ingreso a Agilice', BUILDER)];
  });

  const inSeconds = (seconds: number): Date => new Date(clock.now().getTime() + seconds * 1000);
  const incidentOf = (componentId: string): BulletinDraftInput => ({ kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Lo revisamos.' });
  const maintenance = (over: Partial<Extract<BulletinDraftInput, { kind: 'MAINTENANCE' }>> = {}): BulletinDraftInput => ({
    kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: login }], audience: { kind: 'ALL' }, schedule: { startsAt: inSeconds(DAY), endsAt: inSeconds(2 * DAY), visibleFrom: null }, text: 'Ampliamos.', ...over,
  });
  const draft = async (from: BulletinDraftInput) => (await new CreateBulletinDraft(deps).execute({ actor: publisher, draft: from })).unwrap().bulletinId;
  const publish = async (from: BulletinDraftInput = incidentOf(login)) => {
    const bulletinId = await draft(from);
    (await new PublishBulletin(deps).execute({ actor: publisher, bulletinId, version: 1 })).unwrap();
    return bulletinId;
  };
  const post = async (bulletinId: string, stage: BulletinStage, version = 2) => (await new PostBulletinUpdate(deps).execute({ actor: publisher, bulletinId, version, update: { stage, text: 'Listo' } })).unwrap();
  const bulletinsOf = () => new ListCustomerBulletins({ reader: store, catalogs: deps.catalogs, customers, clock });
  const say = (bulletinId: string, actor: Customer = customer(ANA)) => new MarkAffected({ bulletins: bulletinsOf(), customers, clock }).execute({ actor, bulletinId });
  const read = async (bulletinId: string, actor = publisher) => (await new GetBulletin(deps).execute({ actor, bulletinId })).unwrap();
  const who = (bulletinId: string, actor: ActorRef = helpDesk, page: { limit?: number; cursor?: string } = {}) => new ListAffectedCustomers(deps).execute({ actor, bulletinId, ...page });
  const forget = (bulletinId: string) => new ForgetAffected({ bulletins: store, customers, clock }).execute({ bulletinId });

  describe('saying it', () => {
    it('counts each customer once, however many times they say it, and tells only them that they did', async () => {
      const bulletinId = await publish();
      const at = clock.now();
      expect((await say(bulletinId.toUpperCase())).isOk()).toBe(true);
      clock.advance({ seconds: 60 });
      expect((await say(bulletinId)).isOk()).toBe(true);
      expect((await say(bulletinId, customer(BETO))).isOk()).toBe(true);
      expect((await read(bulletinId)).affectedCount).toBe(2);
      expect((await who(bulletinId)).unwrap().items.find((person) => person.contactId === ANA)?.at).toEqual(at);
      const told = async (contactId: string) => (await bulletinsOf().execute({ actor: customer(contactId) })).map((bulletin) => bulletin.affected);
      expect([await told(ANA), await told(id('c9'))]).toEqual([[true], [false]]);
    });

    // The same reading decides both: what the widget of a customer does not show, they cannot say anything of.
    it('is only of what their widget shows: anything else is not there', async () => {
      const [other, sketch] = [await publish(incidentOf(agile)), await draft(incidentOf(login))];
      const someday = await publish(maintenance({ schedule: { startsAt: inSeconds(3 * DAY), endsAt: inSeconds(4 * DAY), visibleFrom: inSeconds(DAY) } }));
      const forNorth = await publish({ ...incidentOf(login), audience: { kind: 'SOME', companyIds: [NORTH] } });
      for (const bulletinId of [other, sketch, someday, NOTHING, 'not-an-id']) expect((await say(bulletinId)).unwrapErr(), bulletinId).toBeInstanceOf(BulletinNotFoundError);
      expect((await say(forNorth, customer(BETO))).unwrapErr()).toBeInstanceOf(BulletinNotFoundError);
      expect((await say(forNorth)).isOk()).toBe(true);
      expect(await customers.affectedCounts([other, sketch, someday, forNorth])).toEqual(new Map([[forNorth, 1]]));
    });

    it('is only of an incident that is still open', async () => {
      const [planned, solved] = [await publish(maintenance()), await publish()];
      await post(solved, 'RESOLVED');
      expect((await say(planned)).unwrapErr()).toBeInstanceOf(BulletinNotAnIncidentError);
      expect((await say(solved)).unwrapErr()).toBeInstanceOf(BulletinClosedError);
      expect(await customers.affectedCounts([planned, solved])).toEqual(new Map());
    });

    it('is no event: neither the outbox nor the audit is ever purged', async () => {
      const bulletinId = await publish();
      const told = store.outbox.length;
      await say(bulletinId);
      expect(store.outbox).toHaveLength(told);
    });
  });

  describe('how many they are', () => {
    it('is said of every published incident to whoever reads the bulletins, and never of a draft nor of a maintenance', async () => {
      const [quiet, closed, open] = [await publish(), await publish(), await publish()];
      await Promise.all([draft(incidentOf(login)), publish(maintenance())]);
      for (const contactId of [ANA, BETO, CARLA]) await say(open, customer(contactId));
      await say(closed);
      await post(closed, 'RESOLVED');
      const viewer = agent({ memberships: [{ productId: BUILDER, role: 'VIEWER' }] });
      const board = (await new ListBulletins(deps).execute({ actor: viewer })).unwrap();
      const counted = (rows: ReadonlyArray<{ readonly id: string; readonly affectedCount: number | null }>) => rows.map((row) => [row.id, row.affectedCount]);
      expect(counted(board.open)).toEqual([[expect.any(String), null], [open, 3], [quiet, 0]]);
      expect(board.drafts.map((row) => row.affectedCount)).toEqual([null]);
      expect(counted((await new ListPastBulletins(deps).execute({ actor: viewer, state: 'CLOSED' })).unwrap().items)).toEqual([[closed, 1]]);
      expect([(await read(open, viewer)).affectedCount, (await read(board.drafts[0]!.id)).affectedCount]).toEqual([3, null]);
    });
  });

  describe('who they are', () => {
    // ADR-0173 §10: «Quiénes son lo ve solo la mesa de ayuda del producto que conoce a ese contacto; los demás ven la cantidad.»
    it('is told to the help desk, of the customers its products know, the last one first, and how many are left out', async () => {
      const bulletinId = await publish();
      const at: Date[] = [];
      for (const contactId of [ANA, CARLA, BETO]) {
        await say(bulletinId, customer(contactId));
        at.push(clock.now());
        clock.advance({ seconds: 60 });
      }
      expect((await who(bulletinId.toUpperCase())).unwrap()).toEqual({
        total: 2,
        others: 1,
        items: [{ contactId: BETO, displayName: 'Beto Soto', companyName: null, at: at[2] }, { contactId: ANA, displayName: 'Ana Pérez', companyName: 'Constructora Norte', at: at[0] }],
        nextCursor: null,
      });
      expect([(await read(bulletinId, helpDesk)).canSeeAffected, (await read(bulletinId)).canSeeAffected]).toEqual([true, false]);
    });

    it('does not say who somebody is while their data are frozen, except to the privacy officer (ADR-0191 §5)', async () => {
      const bulletinId = await publish();
      customers.put({ id: ANA, displayName: 'Ana Pérez', companyId: NORTH, knownIn: [DESK], frozenAt: FROZEN_AT });
      await say(bulletinId);
      const row = { contactId: ANA, at: clock.now(), frozenAt: FROZEN_AT };
      expect((await who(bulletinId)).unwrap()).toMatchObject({ total: 1, items: [{ ...row, displayName: FROZEN_PERSON.displayName, companyName: null, contentWithheld: true }] });
      expect((await who(bulletinId, privacyDesk)).unwrap().items).toEqual([{ ...row, displayName: 'Ana Pérez', companyName: 'Constructora Norte' }]);
    });

    it('comes a page at a time', async () => {
      const bulletinId = await publish();
      for (const contactId of [ANA, BETO]) await say(bulletinId, customer(contactId));
      const first = (await who(bulletinId, helpDesk, { limit: 1 })).unwrap();
      expect([first.items.map((person) => person.contactId), first.total, first.others]).toEqual([[BETO], 2, 0]); // at the same time: the id breaks the tie
      const next = (await who(bulletinId, helpDesk, { limit: 1, cursor: first.nextCursor! })).unwrap();
      expect([next.items.map((person) => person.contactId), next.nextCursor]).toEqual([[ANA], null]);
      expect((await who(bulletinId, helpDesk, { limit: 0 })).unwrapErr()).toEqual(new InvalidListQueryError('limit'));
      expect((await who(bulletinId, helpDesk, { cursor: 'nope' })).unwrapErr()).toEqual(new InvalidListQueryError('cursor'));
    });

    it.each([
      ['the administrator of the organization', agent({ tenantAdmin: true })],
      ['a Publicador', publisher],
      ['a supervisor who is not in the help desk', agent({ memberships: [{ productId: DESK, role: 'SUPERVISOR' }] })],
      ['a Lector', agent({ memberships: [{ productId: DESK, role: 'VIEWER' }] })],
      ['a customer', customer(ANA)],
    ])('is not told to %s, before anything is looked up', async (_, actor) => {
      expect((await who(NOTHING, actor)).unwrapErr()).toBeInstanceOf(BulletinNotAllowedError);
    });

    it('is nobody of what nobody can say it of, and there is no bulletin to ask for otherwise', async () => {
      const [sketch, planned, quiet] = [await draft(incidentOf(login)), await publish(maintenance()), await publish()];
      for (const bulletinId of [sketch, planned, quiet]) {
        expect((await who(bulletinId)).unwrap()).toEqual({ total: 0, others: 0, items: [], nextCursor: null });
        expect((await read(bulletinId, helpDesk)).canSeeAffected).toBe(false);
      }
      for (const bulletinId of [NOTHING, 'not-an-id']) expect((await who(bulletinId)).unwrapErr()).toBeInstanceOf(BulletinNotFoundError);
    });
  });

  // ADR-0173 §10: «Se borra 90 días después del cierre.»
  describe('forgetting them', () => {
    const planned = () => scheduler.pending().filter(({ type }) => type === FORGET_AFFECTED_TASK).map(({ payload, runAt }) => ({ payload, runAt }));

    it('is planned once, for 90 days after it is closed, and never for a maintenance', async () => {
      const [bulletinId, other] = [await publish(), await publish(maintenance())];
      await post(other, 'FINISHED');
      expect(planned()).toEqual([]);
      await post(bulletinId, 'RESOLVED');
      const task = { payload: { bulletinId }, runAt: inSeconds(90 * DAY) };
      expect(planned()).toEqual([task]);
      clock.advance({ seconds: DAY });
      (await new CorrectBulletinUpdate(deps).execute({ actor: publisher, bulletinId, version: 3, updateId: (await read(bulletinId)).updates[0]!.id, text: 'Lo revisábamos.' })).unwrap();
      expect(planned()).toEqual([task]);
    });

    it('leaves how many they were, and nobody to ask for', async () => {
      const [bulletinId, other] = [await publish(), await publish()];
      for (const contactId of [ANA, BETO, CARLA]) await say(bulletinId, customer(contactId));
      await say(other);
      await post(bulletinId, 'RESOLVED');
      expect((await read(bulletinId, helpDesk)).canSeeAffected).toBe(true);
      clock.advance({ seconds: 90 * DAY });
      expect((await forget(bulletinId)).unwrap()).toBeNull();
      expect(await customers.affectedCounts([bulletinId, other])).toEqual(new Map([[other, 1]]));
      const { affectedCount, canSeeAffected } = await read(bulletinId, helpDesk);
      expect([affectedCount, canSeeAffected]).toEqual([3, false]);
      expect((await who(bulletinId)).unwrap()).toEqual({ total: 0, others: 3, items: [], nextCursor: null });
    });

    it('waits for its day, whenever it is asked before', async () => {
      const bulletinId = await publish();
      await say(bulletinId);
      await post(bulletinId, 'RESOLVED');
      const day = inSeconds(90 * DAY);
      clock.advance({ seconds: 90 * DAY - 1 });
      expect((await forget(bulletinId)).unwrap()).toEqual(day);
      expect((await customers.affectedCounts([bulletinId])).get(bulletinId)).toBe(1);
      expect((await read(bulletinId, helpDesk)).canSeeAffected).toBe(true);
      clock.advance({ seconds: 1 });
      expect((await forget(bulletinId)).unwrap()).toBeNull();
      expect(await customers.affectedCounts([bulletinId])).toEqual(new Map());
    });

    it('goes on from where it was cut: the number is written before they are forgotten', async () => {
      const bulletinId = await publish();
      await say(bulletinId);
      await post(bulletinId, 'RESOLVED');
      clock.advance({ seconds: 90 * DAY });
      const cut = new ForgetAffected({ bulletins: store, clock, customers: { affectedCounts: (ids) => customers.affectedCounts(ids), forgetAffected: () => Promise.reject(new Error('store unavailable')) } });
      await expect(cut.execute({ bulletinId })).rejects.toThrow('store unavailable');
      expect((await customers.affectedCounts([bulletinId])).get(bulletinId)).toBe(1);
      expect((await forget(bulletinId)).isOk()).toBe(true);
      expect([(await read(bulletinId)).affectedCount, await customers.affectedCounts([bulletinId])]).toEqual([1, new Map()]);
    });

    it('waits when somebody was changing the bulletin, and forgets nobody of an open one nor of one that is not there', async () => {
      const [bulletinId, open] = [await publish(), await publish()];
      for (const target of [bulletinId, open]) await say(target);
      await post(bulletinId, 'RESOLVED');
      clock.advance({ seconds: 90 * DAY });
      const busy = new ForgetAffected({ bulletins: { findById: (target) => store.findById(target), save: () => Promise.resolve(Err(new ConcurrencyError('Bulletin', bulletinId))) }, customers, clock });
      expect((await busy.execute({ bulletinId })).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      for (const target of [open, NOTHING]) expect((await forget(target)).isOk()).toBe(true);
      expect(await customers.affectedCounts([bulletinId, open])).toEqual(new Map([[bulletinId, 1], [open, 1]]));
    });
  });
});
