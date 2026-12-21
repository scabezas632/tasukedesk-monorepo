import { escalationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { Escalation } from '../../../domain/escalation.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';
import { CLOSED_QUEUE_SORT, closedFilter, closedQueueFilter, HELP_DESK_QUEUE_SORT, helpDeskGroupFilter, MongoEscalationRepository, QUEUE_PROJECTION, TEAM_QUEUE_SORT, takenByFilter, teamQueueFilter } from '../mongo-escalation.repository.js';
import { MongoEscalationTicketReader } from '../mongo-escalation-ticket.reader.js';
import { escalationRepositoryContract } from './escalation.repository.contract.js';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { FIRST_ROUNDS, NO_LEVEL_SLA_DUE } from '../../../domain/level-sla.js';
import { CLOSED_ESCALATION_STATES, EscalationState, OPEN_ESCALATION_STATES } from '../../../domain/escalation.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

describe('MongoEscalationRepository', () => {
  let db: TestDatabase;
  let escalations: Model<EscalationDoc>;
  let outbox: Model<OutboxDoc>;
  let runner: MongoTransactionRunner;
  let repository: MongoEscalationRepository;
  let reader: MongoEscalationTicketReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    escalations = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([escalations.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(escalationsEventSchemas)) schemas.register(type, schema); // the real contracts
    runner = new MongoTransactionRunner(db.connection);
    repository = new MongoEscalationRepository(scoped(escalations), new AggregateWriter(runner, outbox, new OutboxMapper(schemas)));
    reader = new MongoEscalationTicketReader(scoped(escalations));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([escalations.deleteMany({}), outbox.deleteMany({})]);
  };

  escalationRepositoryContract(() => Promise.resolve({ repository, queue: repository, copies: repository, repairs: repository, reset }));

  describe('on MongoDB', () => {
    let contexts: DefaultDomainContextFactory;
    beforeEach(async () => {
      await reset();
      contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    });
    const ctxOf = (agentId: string) =>
      contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));
    const anEscalation = (ticketId = TICKET, windowKey: string | null = null, target = TECH, openedBy = HELPER): Escalation =>
      expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey, target, reason: 'Jane reports a login loop', summary: 'jane@example.test cannot log in' }, ctxOf(openedBy)));

    // ADR-0065 §3: the walk over what a deactivated agent took reads their escalations through the index of the takers, never the tenant's escalations.
    it('finds what an agent took through the tenant and takers index, in its order, examining only that agent\'s escalations', async () => {
      const OTHER = '00000000-0000-7000-8000-00000000a003';
      for (let index = 0; index < 30; index += 1) {
        const escalation = anEscalation();
        expectOk(escalation.take(ctxOf(index < 4 ? SPECIALIST : OTHER)));
        expectOk(await repository.save(escalation));
      }
      const first = await repository.findIdsTakenBy(SPECIALIST, 2);
      expect(first).toHaveLength(2);
      for (const after of [undefined, first.at(-1)]) {
        const explained = (await escalations.collection
          .find({ ...takenByFilter(SPECIALIST, after), tenantId: toBinary(TEST_TENANT_ID) }, { projection: { _id: 1 }, sort: { _id: 1 }, limit: 2 })
          .explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
        const plan = JSON.stringify(explained.queryPlanner.winningPlan);
        expect(plan).toContain('"indexName":"tenantId_1_legs.takenBy_1__id_1"');
        expect(plan).not.toContain('COLLSCAN');
        expect(plan).not.toContain('"stage":"SORT"'); // read in the order of the index
        expect(explained.executionStats.nReturned).toBe(2);
        expect(explained.executionStats.totalDocsExamined).toBe(2); // none of the 26 escalations of the other agent
      }
    });

    // ADR-0161 §10: a replica of the previous version closes an escalation without knowing the instants, so they stay as they were.
    it('never counts a closed escalation as breached or at risk, whatever instants an older replica left on it, and a repair clears them', async () => {
      const escalation = anEscalation();
      expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
      expectOk(await repository.save(escalation));
      await repository.writeFirstTicket(escalation.id, { ticketId: TICKET, version: 1, priorityRank: 0, subject: 'Invoice' });
      expect(await repository.idsToRepair(10)).toEqual([]);
      const past = new Date(Date.UTC(2020, 0, 1));
      await escalations.collection.updateOne({ _id: toBinary(escalation.id) }, { $set: { levelSlaBreachAt: past, levelSlaAtRiskAt: past } });
      const states = [EscalationState.RETURNED];
      expect(await repository.countQueue({ scope: { teamIds: [TECH.id] }, states, cap: 10 })).toEqual([{ state: 'RETURNED', count: 1 }]);
      expect(await repository.countQueue({ scope: { teamIds: [TECH.id] }, states, cap: 10, sla: { kind: 'breached', now: new Date() } })).toEqual([{ state: 'RETURNED', count: 0 }]);
      expect(await repository.countHelpDesk({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states, cap: 10, sla: { kind: 'breached', now: new Date() } })).toEqual([{ state: 'RETURNED', count: 0 }]);
      expect(await repository.idsToRepair(10)).toEqual([escalation.id]);
      const snapshot = (await repository.findById(escalation.id)).unwrap().toSnapshot();
      expect(await repository.writeSlaInstants(snapshot)).toBe(true);
      expect(await escalations.collection.findOne({ _id: toBinary(escalation.id) })).toMatchObject({ levelSlaBreachAt: null, levelSlaAtRiskAt: null, version: snapshot.version });
      expect(await repository.idsToRepair(10)).toEqual([]);
    });

    describe('stored level clocks it cannot read (R3 review): one bad row never fails a page', () => {
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      const withClocks = async (): Promise<string> => {
        const escalation = anEscalation();
        escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar }, ctxOf(HELPER));
        expectOk(await repository.save(escalation));
        return escalation.id;
      };
      const tamper = async (id: string, update: Record<string, unknown>): Promise<void> => {
        await escalations.collection.updateOne({ _id: toBinary(id) }, update);
      };

      it.each<[string, Record<string, unknown>]>([
        ['a clock state that is not the model\'s', { $set: { 'legs.0.sla.take.state': 'WAITING' } }],
        ['a priority that is not the model\'s', { $set: { 'legs.0.sla.priority': 'CRITICAL' } }],
        ['due stretches that are not the model\'s', { $set: { 'legs.0.sla.rounds': { TAKE: { AT_RISK: -1, BREACHED: 0 }, RESOLVE: { AT_RISK: 0, BREACHED: 0 } } } }],
        ['a clock that is not an object', { $set: { 'legs.0.sla.resolve': 'RUNNING' } }],
      ])('reads %s as no clocks, in the queue, the view and the list of a ticket, and logs the escalation id only', async (_, update) => {
        const logger = new FakeAppLogger();
        const tolerant = new MongoEscalationRepository(scoped(escalations), new AggregateWriter(runner, outbox, new OutboxMapper(new EventSchemaRegistry())), logger);
        const bad = await withClocks();
        const good = await withClocks();
        await tamper(bad, update);
        const page = await tolerant.page({ scope: { teamIds: [TECH.id] }, states: ['PENDING'], limit: 10, after: undefined });
        expect(page.map((row) => [row.id, row.levelSla === null])).toEqual([[good, false], [bad, true]]);
        expect((await tolerant.findById(bad)).unwrap().levelSla).toBeNull();
        expect((await tolerant.findByTicket(TICKET)).map((escalation) => escalation.levelSla === null)).toEqual([true, false]);
        expect(logger.warnings.length).toBeGreaterThan(0);
        expect(logger.warnings.every((line) => line.event === 'escalation_level_sla_unreadable' && JSON.stringify(line.fields) === JSON.stringify({ escalationId: bad }))).toBe(true);
      });

      it('keeps the stored clocks it cannot read through the next change and save, and starts no fresh ones over them (B5)', async () => {
        const logger = new FakeAppLogger();
        const schemas = new EventSchemaRegistry();
        for (const [type, schema] of Object.entries(escalationsEventSchemas)) schemas.register(type, schema);
        const tolerant = new MongoEscalationRepository(scoped(escalations), new AggregateWriter(runner, outbox, new OutboxMapper(schemas)), logger);
        const bad = await withClocks();
        await tamper(bad, { $set: { 'legs.0.sla.take.state': 'WAITING' } });
        const stored = (await escalations.collection.findOne({ _id: toBinary(bad) }))?.['legs'][0].sla;
        const escalation = (await tolerant.findById(bad)).unwrap();
        expect(escalation.startLevelSla({ policyId: null, priority: 'LOW', targets: { takeMinutes: 5, resolveMinutes: 10 }, calendar }, ctxOf(SPECIALIST))).toBe(false);
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        expectOk(await tolerant.save(escalation));
        const saved = await escalations.collection.findOne({ _id: toBinary(bad) });
        expect(saved?.['state']).toBe('IN_PROGRESS');
        expect(saved?.['legs'][0].sla).toEqual(stored);
        expect((await tolerant.findById(bad)).unwrap().levelSla).toBeNull(); // still unreadable, still reported
        expect(logger.warnings.every((line) => line.event === 'escalation_level_sla_unreadable')).toBe(true);
      });

      // ADR-0136 §5: documents stored before the take switch stay valid as they are; the new fields appear only when they mean something.
      it('reads a leg stored without `takeSuspended` as one that does not suspend its take, and writes no such field until the take is suspended (ADR-0136)', async () => {
        const id = await withClocks();
        const rawSla = async (): Promise<Record<string, unknown>> => (await escalations.collection.findOne({ _id: toBinary(id) }))?.['legs'][0].sla as Record<string, unknown>;
        expect(Object.keys(await rawSla())).not.toContain('takeSuspended'); // an old document and a new one with the take on look the same
        const escalation = (await repository.findById(id)).unwrap();
        expect(escalation.levelSla).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } });
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        expectOk(await repository.save(escalation));
        expect(Object.keys(await rawSla())).not.toContain('takeSuspended'); // saved again by another change: the clocks are not rewritten with the new field
        const again = (await repository.findById(id)).unwrap();
        expect(again.followTakeSwitch(false)).toBe(false); // taken: nothing to suspend
        const other = await withClocks();
        const suspended = (await repository.findById(other)).unwrap();
        expect(suspended.followTakeSwitch(false)).toBe(true);
        expectOk(await repository.save(suspended));
        const raw = (await escalations.collection.findOne({ _id: toBinary(other) }))?.['legs'][0].sla;
        expect(raw.takeSuspended).toBe(true);
        expect(raw.take).toMatchObject({ state: 'RUNNING' });
        const resumed = (await repository.findById(other)).unwrap();
        expect(resumed.followTakeSwitch(true)).toBe(true);
        expectOk(await repository.save(resumed));
        const after = (await escalations.collection.findOne({ _id: toBinary(other) }))?.['legs'][0].sla;
        expect(Object.keys(after)).not.toContain('takeSuspended'); // a resume clears the stored flag, whatever the save path
        expect(after.take).toMatchObject({ state: 'RUNNING' });
        expect((await repository.findById(other)).unwrap().levelSla).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } });
      });

      it('stores a leg without a take clock as `take: null`, and reads it back with the time to resolve alone (ADR-0136)', async () => {
        const escalation = anEscalation();
        escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar, measureTake: false }, ctxOf(HELPER));
        expectOk(await repository.save(escalation));
        expect((await escalations.collection.findOne({ _id: toBinary(escalation.id) }))?.['legs'][0].sla.take).toBeNull();
        expect((await repository.findById(escalation.id)).unwrap().levelSla).toMatchObject({ take: null, takeSuspended: false, resolve: { state: 'RUNNING' } });
      });

      it('reads a leg stored before the level clocks as one without clocks, and clocks stored before the due stretches in their first one, silently', async () => {
        const logger = new FakeAppLogger();
        const tolerant = new MongoEscalationRepository(scoped(escalations), new AggregateWriter(runner, outbox, new OutboxMapper(new EventSchemaRegistry())), logger);
        const legacy = await withClocks();
        const older = await withClocks();
        await tamper(legacy, { $unset: { 'legs.0.sla': '' } });
        await tamper(older, { $unset: { 'legs.0.sla.rounds': '' } });
        expect((await tolerant.findById(legacy)).unwrap().levelSla).toBeNull();
        expect((await tolerant.findById(older)).unwrap().levelSla?.rounds).toEqual(FIRST_ROUNDS);
        expect((await tolerant.page({ scope: { teamIds: [TECH.id] }, states: ['PENDING'], limit: 10, after: undefined })).map((row) => row.levelSla?.rounds ?? null)).toEqual([FIRST_ROUNDS, null]);
        expect(logger.warnings).toEqual([]);
      });
    });

    // Product decision of 2026-10-16: both queues read in the order of the due key through an index of their own, with no sort stage (plans on data: on an
    // empty collection every candidate index costs the same).
    describe('the plans of the queues ordered by SLA urgency', () => {
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      const seed = async (): Promise<void> => {
        for (let i = 0; i < 60; i += 1) {
          // ADR-0062 §4: a help desk of many agents, each of whom opened a few escalations, some of them closed by now.
          const escalation = anEscalation(i % 2 === 0 ? TICKET : OTHER_TICKET, null, i % 3 === 0 ? BILLING : TECH, `00000000-0000-7000-8000-00000000b${(i % 12).toString(16).padStart(3, '0')}`);
          if (i % 4 !== 0) escalation.startLevelSla({ policyId: null, priority: 'NORMAL', targets: { takeMinutes: 30 + (i % 7) * 10, resolveMinutes: 1080 }, calendar }, ctxOf(HELPER));
          if (i % 5 === 0) expectOk(escalation.take(ctxOf(SPECIALIST)));
          if (i % 10 === 0) expectOk(escalation.requestInformation('Which card?', ctxOf(SPECIALIST)));
          if (i % 7 === 3 && i % 10 !== 0) expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
          escalation.keepLevelSla(calendar, ctxOf(SPECIALIST));
          expectOk(await repository.save(escalation));
        }
      };
      const winning = async (filter: Record<string, unknown>, sort: Record<string, 1 | -1>): Promise<string> => {
        const explained = (await escalations.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: QUEUE_PROJECTION, sort, limit: 26 }).explain('queryPlanner')) as { queryPlanner: { winningPlan: unknown } };
        return JSON.stringify(explained.queryPlanner.winningPlan);
      };
      const after = { dueKey: new Date(Date.UTC(2026, 0, 1)), id: '00000000-0000-7000-8000-00000000ffff' };
      const OPENER = '00000000-0000-7000-8000-00000000b003';

      it.each<[string, Record<string, unknown> | undefined, Record<string, 1 | -1>, string | null, boolean]>([
        ['the queue of a team', teamQueueFilter({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, after: undefined }), TEAM_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_levelSlaDueKey_1__id_-1', true],
        ['the queue of a team, one state', teamQueueFilter({ scope: { teamIds: [TECH.id] }, states: [EscalationState.PENDING], after: undefined }), TEAM_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_levelSlaDueKey_1__id_-1', true],
        ['the second page of the queue of a team', teamQueueFilter({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, after }), TEAM_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_levelSlaDueKey_1__id_-1', false],
        // ADR-0134 §1: the holder is a residual filter; the planner may read by the queue's index or by `legs.takenBy`, through an index either way.
        ['the queue of a team, what an agent holds', teamQueueFilter({ scope: { teamIds: [TECH.id] }, holderId: SPECIALIST, states: OPEN_ESCALATION_STATES, after: undefined }), TEAM_QUEUE_SORT, null, false],
        ['the open escalations of a product, what an agent holds', teamQueueFilter({ scope: { productId: PRODUCT }, holderId: SPECIALIST, states: OPEN_ESCALATION_STATES, after }), TEAM_QUEUE_SORT, null, false],
        ['the closed escalations of a product, what an agent holds', closedQueueFilter({ scope: { productId: PRODUCT }, holderId: SPECIALIST, states: CLOSED_ESCALATION_STATES, after: undefined }), CLOSED_QUEUE_SORT, null, false],
        ['a group of «Mis derivaciones»', helpDeskGroupFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined }, [EscalationState.PENDING, EscalationState.IN_PROGRESS], undefined), HELP_DESK_QUEUE_SORT, 'tenantId_1_ownerTeamId_1_state_1_levelSlaDueKey_1__id_1', true],
        // The tickets assigned to one agent are few: the planner may read them by ticket and sort the handful it finds.
        ['a group of «Mis derivaciones», the assigned tickets', helpDeskGroupFilter({ ownerTeamIds: [HELP_DESK], ticketIds: [TICKET], openedBy: undefined }, [EscalationState.PENDING, EscalationState.IN_PROGRESS], undefined), HELP_DESK_QUEUE_SORT, null, false],
        // On this little data the planner may weigh the product's open index too (ADR-0129 §6): it reads through an index either way.
        ['the second page of a group of «Mis derivaciones»', helpDeskGroupFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined }, [EscalationState.PENDING, EscalationState.IN_PROGRESS], { ...after, dueKey: NO_LEVEL_SLA_DUE }), HELP_DESK_QUEUE_SORT, null, false],
        // ADR-0062 §4: «Derivé yo» reads by whoever opened it; the help desk teams stay a residual filter.
        ['the open escalations an agent opened, one group', helpDeskGroupFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: OPENER }, [EscalationState.PENDING, EscalationState.IN_PROGRESS], undefined), HELP_DESK_QUEUE_SORT, 'tenantId_1_openedBy_1_state_1_levelSlaDueKey_1__id_1', true],
        ['the second page of the open escalations an agent opened', helpDeskGroupFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: OPENER }, [EscalationState.AWAITING_INFORMATION], { ...after, dueKey: NO_LEVEL_SLA_DUE }), HELP_DESK_QUEUE_SORT, 'tenantId_1_openedBy_1_state_1_levelSlaDueKey_1__id_1', false],
        ['the closed escalations an agent opened', closedFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: OPENER, states: CLOSED_ESCALATION_STATES, after: undefined }), CLOSED_QUEUE_SORT, 'tenantId_1_openedBy_1_state_1_closure.at_-1__id_-1', true],
        ['the second page of the closed escalations an agent opened', closedFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: OPENER, states: CLOSED_ESCALATION_STATES, after: { closedAt: after.dueKey, id: after.id } }), CLOSED_QUEUE_SORT, 'tenantId_1_openedBy_1_state_1_closure.at_-1__id_-1', false],
      ])('%s reads through an index', async (_, filter, sort, indexName, inOrder) => {
        await seed();
        const text = await winning(filter ?? {}, sort);
        expect(text).toContain('IXSCAN');
        expect(text).not.toContain('COLLSCAN');
        if (indexName !== null) expect(text).toContain(indexName);
        if (inOrder) expect(text).not.toContain('"stage":"SORT"'); // read in order: no blocking sort
      });

      // ADR-0129 §6: the new combinations. On this little data the planner may weigh a sort of a handful of rows against an index merge, so the plan is asked with the
      // index hinted: it must read in the order of the sort with no blocking stage, which is what the index is for.
      it.each<[string, Record<string, unknown> | undefined, Record<string, 1 | -1>, string]>([
        ['the open escalations at some teams', teamQueueFilter({ scope: { teamIds: [TECH.id, BILLING.id] }, states: OPEN_ESCALATION_STATES, after: undefined }), TEAM_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_levelSlaDueKey_1__id_-1'],
        ['the open escalations of a product', teamQueueFilter({ scope: { productId: PRODUCT }, states: OPEN_ESCALATION_STATES, after: undefined }), TEAM_QUEUE_SORT, 'tenantId_1_productId_1_state_1_levelSlaDueKey_1__id_-1'],
        ['the second page of the open escalations of a product', teamQueueFilter({ scope: { productId: PRODUCT }, states: OPEN_ESCALATION_STATES, after }), TEAM_QUEUE_SORT, 'tenantId_1_productId_1_state_1_levelSlaDueKey_1__id_-1'],
        ['the closed escalations at some teams', closedQueueFilter({ scope: { teamIds: [TECH.id, BILLING.id] }, states: CLOSED_ESCALATION_STATES, after: undefined }), CLOSED_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_closure.at_-1__id_-1'],
        ['the second page of the closed escalations at a team', closedQueueFilter({ scope: { teamIds: [TECH.id] }, states: CLOSED_ESCALATION_STATES, after: { closedAt: after.dueKey, id: after.id } }), CLOSED_QUEUE_SORT, 'tenantId_1_teamId_1_state_1_closure.at_-1__id_-1'],
        ['the closed escalations of a product', closedQueueFilter({ scope: { productId: PRODUCT }, states: CLOSED_ESCALATION_STATES, after: undefined }), CLOSED_QUEUE_SORT, 'tenantId_1_productId_1_state_1_closure.at_-1__id_-1'],
        ['one closed state of a product', closedQueueFilter({ scope: { productId: PRODUCT }, states: [EscalationState.RESOLVED], after: undefined }), CLOSED_QUEUE_SORT, 'tenantId_1_productId_1_state_1_closure.at_-1__id_-1'],
        ['the closed escalations of «Todas»', closedFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: CLOSED_ESCALATION_STATES, after: undefined }), CLOSED_QUEUE_SORT, 'tenantId_1_ownerTeamId_1_state_1_closure.at_-1__id_-1'],
        ['the second page of the closed escalations of «Todas»', closedFilter({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: CLOSED_ESCALATION_STATES, after: { closedAt: after.dueKey, id: after.id } }), CLOSED_QUEUE_SORT, 'tenantId_1_ownerTeamId_1_state_1_closure.at_-1__id_-1'],
      ])('%s has an index that reads it in order', async (_, filter, sort, indexName) => {
        await seed();
        const explained = (await escalations.collection.find({ ...(filter ?? {}), tenantId: toBinary(TEST_TENANT_ID) }, { projection: QUEUE_PROJECTION, sort, limit: 26, hint: indexName }).explain('queryPlanner')) as { queryPlanner: { winningPlan: unknown } };
        const text = JSON.stringify(explained.queryPlanner.winningPlan);
        expect(text).toContain(indexName);
        expect(text).not.toContain('COLLSCAN');
        expect(text).not.toContain('"stage":"SORT"'); // read in order: no blocking sort
      });

      it('reads the closed escalations of the assigned tickets of «Asignadas a mí» through an index, whatever it sorts', async () => {
        await seed();
        const text = await winning(closedFilter({ ownerTeamIds: [HELP_DESK], ticketIds: [TICKET], openedBy: undefined, states: CLOSED_ESCALATION_STATES, after: undefined }) ?? {}, CLOSED_QUEUE_SORT);
        expect(text).toContain('IXSCAN');
        expect(text).not.toContain('COLLSCAN');
      });
    });

    it('reads when an escalation closed for a row, never the closing text nor any other text (ADR-0062 §3)', () => {
      const keys = Object.keys(QUEUE_PROJECTION);
      expect(keys.filter((key) => key.startsWith('closure'))).toEqual(['closure.at']);
      expect(keys.filter((key) => /pii|notes|informationRequests|reason/.test(key))).toEqual([]);
    });

    it('writes the events with the aggregate, by ids only, and keeps every text under pii', async () => {
      const escalation = anEscalation();
      expectOk(await repository.save(escalation));
      const rows = await outbox.find().lean();
      expect(rows.map((row) => [row.type, row.aggregateType, row.aggregateVersion])).toEqual([['escalations.escalation-opened', 'Escalation', 1]]);
      expect(JSON.stringify(rows)).not.toMatch(/jane|login loop/i);
      const doc = (await escalations.findOne().lean())!;
      expect(doc.pii).toEqual({ reason: 'Jane reports a login loop', summary: 'jane@example.test cannot log in' });
      expect(JSON.stringify({ ...doc, pii: null })).not.toMatch(/jane|login loop/i);
    });

    it('writes neither the escalation nor its events when the unit of work rolls back', async () => {
      const escalation = anEscalation();
      const result = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
        expectOk(await repository.save(escalation));
        return Err(new ConcurrencyError('Escalation', escalation.id));
      });
      expectErr(result, ConcurrencyError);
      expect(await escalations.countDocuments()).toBe(0);
      expect(await outbox.countDocuments()).toBe(0);
    });

    describe('MongoEscalationTicketReader (implements the ports ticketing asks: golden rule 6, ADR-0053 §4, ADR-0055 §6)', () => {
      it('says whether a ticket has an open escalation and which window it is in', async () => {
        expect(await reader.hasOpenEscalations(TICKET)).toBe(false);
        expect(await reader.openWindowOf(TICKET)).toBeNull();
        const first = anEscalation();
        expectOk(await repository.save(first));
        const second = anEscalation(TICKET, first.id, BILLING);
        expectOk(await repository.save(second));
        expect(await reader.hasOpenEscalations(TICKET)).toBe(true);
        expect(await reader.hasOpenEscalations(TICKET.toUpperCase())).toBe(true);
        expect(await reader.openWindowOf(TICKET)).toBe(first.id);
        expect(await reader.hasOpenEscalations(OTHER_TICKET)).toBe(false);
        expect(await reader.hasOpenEscalations('not-an-id')).toBe(false);
        expect(await inTenant(OTHER_TENANT_ID, () => reader.hasOpenEscalations(TICKET))).toBe(false);

        const closing = (await repository.findById(first.id)).unwrap();
        expectOk(closing.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        expectOk(await repository.save(closing));
        expect(await reader.openWindowOf(TICKET)).toBe(first.id); // the window lasts while ANY escalation of it is open
        const last = (await repository.findById(second.id)).unwrap();
        expectOk(last.returnToHelpDesk('Not ours either', ctxOf(SPECIALIST)));
        expectOk(await repository.save(last));
        expect(await reader.hasOpenEscalations(TICKET)).toBe(false);
        expect(await reader.openWindowOf(TICKET)).toBeNull();
      });

      it('says whether an escalation of a ticket waits for the help desk (ADR-0125 §3: AWAITING_INFORMATION), for that ticket and tenant only', async () => {
        const escalation = anEscalation();
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        expectOk(await repository.save(escalation));
        expect(await reader.hasEscalationAwaitingInformation(TICKET)).toBe(false);
        const asking = (await repository.findById(escalation.id)).unwrap();
        expectOk(asking.requestInformation('Which card?', ctxOf(SPECIALIST)));
        expectOk(await repository.save(asking));
        expect(await reader.hasEscalationAwaitingInformation(TICKET)).toBe(true);
        expect(await reader.hasEscalationAwaitingInformation(TICKET.toUpperCase())).toBe(true);
        expect(await reader.hasEscalationAwaitingInformation(OTHER_TICKET)).toBe(false);
        expect(await reader.hasEscalationAwaitingInformation('not-an-id')).toBe(false);
        expect(await inTenant(OTHER_TENANT_ID, () => reader.hasEscalationAwaitingInformation(TICKET))).toBe(false);
        const answered = (await repository.findById(escalation.id)).unwrap();
        expectOk(answered.provideInformation('The Visa one', ctxOf(HELPER)));
        expectOk(await repository.save(answered));
        expect(await reader.hasEscalationAwaitingInformation(TICKET)).toBe(false);
      });

      it('answers the tickets an escalation links, the origin first, for a common reply (ADR-0076 §3)', async () => {
        const escalation = anEscalation();
        expectOk(escalation.linkTicket({ ticketId: OTHER_TICKET, windowKey: escalation.id }, ctxOf(HELPER)));
        expectOk(await repository.save(escalation));
        expect((await reader.groupOf(escalation.id.toUpperCase())).unwrap()).toEqual({ originTicketId: TICKET, ticketIds: [TICKET, OTHER_TICKET] });
        expect((await reader.groupOf('00000000-0000-7000-8000-0000000000fe')).isNone()).toBe(true);
        expect((await reader.groupOf('not-an-id')).isNone()).toBe(true);
        expect((await inTenant(OTHER_TENANT_ID, () => reader.groupOf(escalation.id))).isNone()).toBe(true);
      });

      it('answers every team the escalations of a ticket passed through, open or closed, and which tickets reach a team', async () => {
        const escalation = anEscalation();
        expectOk(escalation.redirect(BILLING, 'Billing', ctxOf(SPECIALIST)));
        expectOk(await repository.save(escalation));
        const returned = anEscalation(OTHER_TICKET);
        expectOk(returned.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        expectOk(await repository.save(returned));
        // Every team the escalation passed through keeps read access as history: the one it was redirected away from too.
        expect([...(await reader.teamsOf(TICKET))].sort()).toEqual([TECH.id, BILLING.id].sort());
        expect(await reader.teamsOf(OTHER_TICKET)).toEqual([TECH.id]);
        expect(await reader.teamsOf('not-an-id')).toEqual([]);
        expect([...(await reader.ticketsEscalatedTo([TECH.id], [TICKET, OTHER_TICKET, 'x']))].sort()).toEqual([TICKET, OTHER_TICKET].sort());
        expect([...(await reader.ticketsEscalatedTo([BILLING.id], [TICKET, OTHER_TICKET]))]).toEqual([TICKET]);
        expect([...(await reader.ticketsEscalatedTo([], [TICKET]))]).toEqual([]);
        expect([...(await inTenant(OTHER_TENANT_ID, () => reader.ticketsEscalatedTo([TECH.id], [OTHER_TICKET])))]).toEqual([]);
      });

      const JANE = '00000000-0000-7000-8000-0000000000d1';
      const ACME = '00000000-0000-7000-8000-0000000000d2';
      const ofCustomer = (ticketId: string, contactId: string, companyId: string | null, target = TECH): Escalation =>
        expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target, reason: 'Login loop', summary: 'Cannot log in', customer: { contactId, companyId } }, ctxOf(HELPER)));

      it('keeps the contact and the company of each ticket on its stored link, and reads them back (R3 review, ADR-0066 §3)', async () => {
        const escalation = ofCustomer(TICKET, JANE, ACME);
        expectOk(await repository.save(escalation));
        const stored = await escalations.collection.findOne({ _id: toBinary(escalation.id) });
        expect(stored?.windows).toEqual([{ ticketId: toBinary(TICKET), windowKey: toBinary(escalation.id), contactId: toBinary(JANE), companyId: toBinary(ACME) }]);
        expect(stored !== null && ('contactId' in stored || 'companyId' in stored)).toBe(false);
        expect((await repository.findById(escalation.id)).unwrap().toSnapshot().tickets[0]?.customer).toEqual({ contactId: JANE, companyId: ACME });
        const older = anEscalation(OTHER_TICKET); // opened without them: nothing stored, read as none
        expectOk(await repository.save(older));
        const olderDoc = await escalations.collection.findOne({ _id: toBinary(older.id) });
        expect(olderDoc?.windows[0] !== undefined && ('contactId' in olderDoc.windows[0] || 'companyId' in olderDoc.windows[0])).toBe(false);
        expect((await repository.findById(older.id)).unwrap().toSnapshot().tickets[0]?.customer).toBeUndefined();
      });

      it('reads a customer recorded without ids as a known customer, not as none, so a later company link still reaches it (R3 review)', async () => {
        const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login loop', summary: 'Cannot log in', customer: { contactId: null, companyId: null } }, ctxOf(HELPER)));
        expectOk(await repository.save(escalation));
        const loaded = (await repository.findById(escalation.id)).unwrap();
        expect(loaded.toSnapshot().tickets[0]?.customer).toEqual({ contactId: null, companyId: null });
        expect(loaded.followTicketCompany(TICKET, ACME)).toBe(true);
        expectOk(await repository.save(loaded));
        expect((await repository.findById(escalation.id)).unwrap().toSnapshot().tickets[0]?.customer).toEqual({ contactId: null, companyId: ACME });
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME })).toEqual([TICKET]);
      });

      it('takes a free-mail customer into the history of the company their ticket is linked to later (R3 review)', async () => {
        const escalation = ofCustomer(TICKET, JANE, null);
        expectOk(await repository.save(escalation));
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME })).toEqual([]);
        const loaded = (await repository.findById(escalation.id)).unwrap();
        expect(loaded.followTicketCompany(TICKET, ACME)).toBe(true);
        expectOk(await repository.save(loaded));
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME })).toEqual([TICKET]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE })).toEqual([TICKET]);
      });

      it('answers, by team, product and customer, every ticket an escalation took to a team on any leg, each once (B8, R3 review)', async () => {
        const redirected = ofCustomer(TICKET, JANE, ACME);
        expectOk(redirected.redirect(BILLING, 'Billing', ctxOf(SPECIALIST)));
        expectOk(await repository.save(redirected));
        expectOk(await repository.save(ofCustomer(OTHER_TICKET, JANE, null)));
        expectOk(await repository.save(ofCustomer(OTHER_TICKET, JANE, null, BILLING)));
        expectOk(await repository.save(ofCustomer('00000000-0000-7000-8000-0000000000b3', '00000000-0000-7000-8000-0000000000d9', ACME))); // another customer of the company
        expectOk(await repository.save(anEscalation('00000000-0000-7000-8000-0000000000b4'))); // stored without a customer: never matches
        expect([...(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE }))].sort()).toEqual([TICKET, OTHER_TICKET].sort());
        expect([...(await reader.ticketIdsEscalatedTo([BILLING.id, TECH.id, 'x'], [PRODUCT], { contactId: JANE }))].sort()).toEqual([TICKET, OTHER_TICKET].sort());
        expect([...(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME }))].sort()).toEqual([TICKET, '00000000-0000-7000-8000-0000000000b3'].sort());
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE, companyId: ACME })).toEqual([TICKET]);
        expect(await reader.ticketIdsEscalatedTo([BILLING.id], ['00000000-0000-7000-8000-0000000000bb'], { contactId: JANE })).toEqual([]);
        expect(await reader.ticketIdsEscalatedTo([], [PRODUCT], { contactId: JANE })).toEqual([]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [], { contactId: JANE })).toEqual([]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], {})).toEqual([]); // no customer: nothing (a history always names one)
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: 'jane' })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE }))).toEqual([]);
      });

      it('answers, for an escalation of two customers, only the tickets of the customer or company asked, each by its own link (ADR-0066 §3)', async () => {
        const JOHN = '00000000-0000-7000-8000-0000000000d7';
        const escalation = ofCustomer(TICKET, JANE, null);
        expectOk(escalation.linkTicket({ ticketId: OTHER_TICKET, windowKey: OTHER_TICKET, customer: { contactId: JOHN, companyId: ACME } }, ctxOf(HELPER)));
        expectOk(await repository.save(escalation));
        expect((await repository.findById(escalation.id)).unwrap().toSnapshot().tickets.map((link) => link.customer)).toEqual([{ contactId: JANE, companyId: null }, { contactId: JOHN, companyId: ACME }]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE })).toEqual([TICKET]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JOHN })).toEqual([OTHER_TICKET]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME })).toEqual([OTHER_TICKET]);
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE, companyId: ACME })).toEqual([]); // both of the same link, never across links
        const loaded = (await repository.findById(escalation.id)).unwrap();
        expect(loaded.followTicketCompany(TICKET, ACME)).toBe(true);
        expectOk(await repository.save(loaded));
        expect([...(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { companyId: ACME }))].sort()).toEqual([TICKET, OTHER_TICKET].sort());
        expect(await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], { contactId: JANE, companyId: ACME })).toEqual([TICKET]);
      });

      // R3 review: the set a history page reads is the customer's escalated tickets, however many escalations other customers have at the same team.
      it.each<[string, Record<string, unknown>, string]>([
        ['a customer', { windows: { $elemMatch: { contactId: { $eq: toBinary(JANE) } } } }, 'tenantId_1_windows.contactId_1'],
        ['a company', { windows: { $elemMatch: { companyId: { $eq: toBinary(ACME) } } } }, 'tenantId_1_windows.companyId_1'],
      ])('reads only the escalations of %s through its index, never those of other customers, on data', async (_, customer, index) => {
        for (let i = 0; i < 60; i += 1) expectOk(await repository.save(ofCustomer(i % 2 === 0 ? TICKET : OTHER_TICKET, i < 3 ? JANE : `00000000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`, i < 3 ? ACME : null)));
        const ids = await reader.ticketIdsEscalatedTo([TECH.id], [PRODUCT], JSON.stringify(customer).includes('contactId') ? { contactId: JANE } : { companyId: ACME });
        expect([...ids].sort()).toEqual([TICKET, OTHER_TICKET].sort());
        const filter = { tenantId: toBinary(TEST_TENANT_ID), 'legs.teamId': { $in: [toBinary(TECH.id)] }, productId: { $in: [toBinary(PRODUCT)] }, ...customer };
        const explained = (await escalations.collection.find(filter, { projection: { windows: 1 } }).explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
        const plan = JSON.stringify(explained.queryPlanner.winningPlan);
        expect(plan).toContain(index);
        expect(plan).not.toContain('COLLSCAN');
        expect(explained.executionStats.nReturned).toBe(3);
        expect(explained.executionStats.totalDocsExamined).toBe(3);
      });
    });
  });
});
