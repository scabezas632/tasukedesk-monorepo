import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { EscalationQueueReader, HelpDeskPagePosition } from '../../../application/ports/escalation-queue.reader.js';
import { CLOSED_ESCALATION_STATES, Escalation, EscalationState, OPEN_ESCALATION_STATES } from '../../../domain/escalation.js';
import type { EscalationRepository } from '../../../domain/escalation.repository.js';
import { NO_LEVEL_SLA_DUE } from '../../../domain/level-sla.js';

export interface EscalationRepositoryWorld {
  readonly repository: EscalationRepository;
  readonly queue: EscalationQueueReader;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const DEV = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';
/** Every minute counts: a clock started at the opening is due `target` minutes after it. */
const EVERY_MINUTE = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };

/** The suite both the in-memory and the Mongo stores must pass (tdd-workflow, contract tests). */
export function escalationRepositoryContract(make: () => Promise<EscalationRepositoryWorld>): void {
  let world: EscalationRepositoryWorld;
  let contexts: DefaultDomainContextFactory;
  let clock: FakeClock;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });
  const ctxOf = (agentId: string): DomainContext =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));
  const anEscalation = (ticketId = TICKET, windowKey: string | null = null, openedBy = HELPER, ownerTeamId = HELP_DESK): Escalation =>
    expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId, ticketId, windowKey, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, ctxOf(openedBy)));
  const saved = async (escalation: Escalation): Promise<Escalation> => {
    expectOk(await world.repository.save(escalation));
    return (await world.repository.findById(escalation.id)).unwrap();
  };

  describe('EscalationRepository contract', () => {
    it('persists and reloads every field, texts, legs, requests, notes and closure included, with the version', async () => {
      let escalation = await saved(anEscalation());
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.requestInformation('Which browser?', ctxOf(SPECIALIST)));
      expectOk(escalation.provideInformation('Firefox', ctxOf(HELPER)));
      expectOk(escalation.addNote('Checked the logs', ctxOf(SPECIALIST)));
      expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
      escalation = await saved(escalation);
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.resolve('Deployed a fix', ctxOf(SPECIALIST)));
      const expected = { ...escalation.toSnapshot(), version: 3 };
      expect((await saved(escalation)).toSnapshot()).toEqual(expected);
    });

    it('persists the related tickets that were not linked (ADR-0076 §2), then an empty list in their place', async () => {
      const escalation = await saved(anEscalation());
      escalation.recordRelatedLinkSkips([{ ticketId: OTHER_TICKET, reason: 'ESCALATION_LIMIT_REACHED' }]);
      const reloaded = await saved(escalation);
      expect(reloaded.relatedLinkSkips).toEqual([{ ticketId: OTHER_TICKET, reason: 'ESCALATION_LIMIT_REACHED' }]);
      reloaded.recordRelatedLinkSkips([]);
      expect((await saved(reloaded)).relatedLinkSkips).toEqual([]);
    });

    it('persists and reloads the level clocks of every leg (ADR-0058 §6)', async () => {
      const escalation = anEscalation();
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      escalation.startLevelSla({ policyId: '00000000-0000-7000-8000-00000000f0a1', priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar }, ctxOf(HELPER));
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
      escalation.keepLevelSla(calendar, ctxOf(SPECIALIST));
      escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 60, resolveMinutes: 480 }, calendar }, ctxOf(SPECIALIST));
      // the due stretches of its notices (moved on by priority changes) are kept too
      const snapshot = escalation.toSnapshot();
      const last = snapshot.legs[1];
      if (last?.sla === null || last === undefined) throw new Error('the second leg has clocks');
      const stretched = Escalation.fromSnapshot({ ...snapshot, legs: [snapshot.legs[0] as never, { ...last, sla: { ...last.sla, rounds: { TAKE: { AT_RISK: 2, BREACHED: 1 }, RESOLVE: { AT_RISK: 1, BREACHED: 0 } } } }] });
      const reloaded = (await saved(stretched)).toSnapshot();
      expect(reloaded.legs.map((leg) => leg.sla)).toEqual(stretched.toSnapshot().legs.map((leg) => leg.sla));
      expect(reloaded.legs[1]?.sla?.rounds).toEqual({ TAKE: { AT_RISK: 2, BREACHED: 1 }, RESOLVE: { AT_RISK: 1, BREACHED: 0 } });
      expect(reloaded.legs[0]?.sla?.take?.metAt).not.toBeNull();
      expect(reloaded.legs[1]?.sla?.resolve).toMatchObject({ state: 'RUNNING', targetMinutes: 480 });
    });

    // ADR-0136 §5: a leg may have no take clock (`take: null`) or have it suspended.
    it('persists and reloads a leg without a take clock, and one with its take suspended (ADR-0136)', async () => {
      const calendar = EVERY_MINUTE;
      const without = anEscalation();
      without.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar, measureTake: false }, ctxOf(HELPER));
      const suspended = anEscalation(OTHER_TICKET);
      suspended.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar }, ctxOf(HELPER));
      expect(suspended.followTakeSwitch(false)).toBe(true);
      const [reloadedWithout, reloadedSuspended] = [(await saved(without)).toSnapshot(), (await saved(suspended)).toSnapshot()];
      expect(reloadedWithout.legs[0]?.sla).toEqual(without.toSnapshot().legs[0]?.sla);
      expect(reloadedWithout.legs[0]?.sla).toMatchObject({ take: null, takeSuspended: false });
      expect(reloadedSuspended.legs[0]?.sla).toEqual(suspended.toSnapshot().legs[0]?.sla);
      expect(reloadedSuspended.legs[0]?.sla).toMatchObject({ takeSuspended: true, take: { state: 'RUNNING' } });
    });

    it('persists the resume of a suspended take: it reads back running and not suspended after another save (ADR-0136 §3)', async () => {
      const escalation = anEscalation();
      escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar: EVERY_MINUTE }, ctxOf(HELPER));
      expect(escalation.followTakeSwitch(false)).toBe(true);
      const suspended = await saved(escalation);
      expect(suspended.toSnapshot().legs[0]?.sla).toMatchObject({ takeSuspended: true, take: { state: 'RUNNING' } });
      expect(suspended.followTakeSwitch(true)).toBe(true);
      const resumed = await saved(suspended);
      expect(resumed.toSnapshot().legs[0]?.sla).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } });
      expect(resumed.followTakeSwitch(true)).toBe(false); // nothing left to resume
    });

    it('finds by its time to resolve a leg whose take is missing or suspended, and by its take while that one runs, suspended or not (ADR-0136 §3)', async () => {
      const calendar = EVERY_MINUTE;
      const legTerms = { policyId: null, priority: 'NORMAL' as const, targets: { takeMinutes: 240, resolveMinutes: 1080 }, calendar };
      const started = async (ticketId: string, measureTake: boolean, pauseResolve: boolean, suspendTake = false): Promise<string> => {
        const escalation = anEscalation(ticketId);
        escalation.startLevelSla({ ...legTerms, measureTake }, ctxOf(HELPER));
        if (suspendTake) expect(escalation.followTakeSwitch(false)).toBe(true);
        const snapshot = escalation.toSnapshot();
        const leg = snapshot.legs[0];
        if (leg?.sla === null || leg === undefined) throw new Error('the leg has clocks');
        // A stored shape no command makes alone: the time to resolve paused while the take is unmet, so that only the take could still run.
        const sla = pauseResolve ? { ...leg.sla, resolve: { ...leg.sla.resolve, state: 'PAUSED' as const, dueAt: null } } : leg.sla;
        const stored = Escalation.fromSnapshot({ ...snapshot, legs: [{ ...leg, sla }] });
        expectOk(await world.repository.save(stored));
        return stored.id;
      };
      const [live, suspended, without] = [await started(TICKET, true, false), await started(OTHER_TICKET, true, false, true), await started('00000000-0000-7000-8000-0000000000b3', false, false)];
      const [takeLive, takeSuspended, takeMissing] = [await started('00000000-0000-7000-8000-0000000000b4', true, true), await started('00000000-0000-7000-8000-0000000000b5', true, true, true), await started('00000000-0000-7000-8000-0000000000b6', false, true)];
      const since = (await world.repository.findById(live)).unwrap().levelSla?.resolve.since as Date;
      const later = new Date(since.getTime() + 60_000);
      // the time to resolve runs on the first three, the take alone on `takeLive` and `takeSuspended`: a suspended take keeps counting, so a calendar change rebases it too; a missing one never runs
      const found = await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10);
      expect(found).toEqual([live, suspended, without, takeLive, takeSuspended].sort());
      expect(found).not.toContain(takeMissing);
    });

    it('finds the ids of the escalations of a product whose level clocks run since before an instant, in id order after a cursor (ADR-0059 §3)', async () => {
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      const legTerms = { policyId: null, priority: 'NORMAL' as const, targets: { takeMinutes: 240, resolveMinutes: 1080 }, calendar };
      const withClocks = async (act: (escalation: Escalation) => void = () => undefined): Promise<string> => {
        const escalation = anEscalation();
        escalation.startLevelSla(legTerms, ctxOf(HELPER));
        act(escalation);
        escalation.keepLevelSla(calendar, ctxOf(SPECIALIST));
        expectOk(await world.repository.save(escalation));
        return escalation.id;
      };
      const pending = await withClocks();
      const taken = await withClocks((escalation) => expectOk(escalation.take(ctxOf(SPECIALIST))));
      await withClocks((escalation) => {
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        expectOk(escalation.requestInformation('Which browser?', ctxOf(SPECIALIST)));
      }); // its time to take is met and its time to resolve paused: none runs
      await withClocks((escalation) => expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))));
      expectOk(await world.repository.save(anEscalation())); // no clocks
      const since = (await world.repository.findById(pending)).unwrap().levelSla?.take?.since as Date;
      const later = new Date(since.getTime() + 60_000);
      const ids = [pending, taken].sort();

      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10)).toEqual(ids);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, since, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 1)).toEqual([ids[0]]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10, ids[0])).toEqual([ids[1]]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince('00000000-0000-7000-8000-0000000000ab', later, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince('not-an-id', later, 10)).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10))).toEqual([]);
    });

    it('returns None for an unknown id and for a value that is not an id, and finds any spelling of an id', async () => {
      const escalation = await saved(anEscalation());
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
      expect((await world.repository.findById(escalation.id.toUpperCase())).isSome()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation of the same id', async () => {
      const escalation = anEscalation();
      expectOk(await world.repository.save(escalation));
      expectErr(await world.repository.save(Escalation.fromSnapshot({ ...escalation.toSnapshot(), version: 0 })), ConcurrencyError);
      const stale = (await world.repository.findById(escalation.id)).unwrap();
      const fresh = (await world.repository.findById(escalation.id)).unwrap();
      expectOk(fresh.take(ctxOf(SPECIALIST)));
      expectOk(await world.repository.save(fresh));
      expectOk(stale.addNote('late', ctxOf(SPECIALIST)));
      expectErr(await world.repository.save(stale), ConcurrencyError);
    });

    it('finds the escalations of a ticket, oldest first, and none of another ticket or tenant', async () => {
      const first = await saved(anEscalation());
      const second = await saved(anEscalation(TICKET, first.id));
      await saved(anEscalation(OTHER_TICKET));
      expect((await world.repository.findByTicket(TICKET)).map((e) => [e.id, e.windowKeyOf(TICKET)])).toEqual([
        [first.id, first.id],
        [second.id, first.id],
      ]);
      expect(await world.repository.findByTicket('not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findByTicket(TICKET))).toEqual([]);
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findById(first.id))).isNone()).toBe(true);
    });
  });

  describe('EscalationQueueReader contract', () => {
    it('pages the escalations at a team now, newest first, by state, after a cursor, asking one row more than the limit', async () => {
      const a = await saved(anEscalation());
      const b = await saved(anEscalation(OTHER_TICKET));
      const c = anEscalation(TICKET, a.id);
      expectOk(c.redirect(DEV, 'Code', ctxOf(SPECIALIST)));
      await saved(c);
      const taken = (await world.repository.findById(b.id)).unwrap();
      expectOk(taken.take(ctxOf(SPECIALIST)));
      await saved(taken);

      const page = await world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 1, after: undefined });
      expect(page.map((row) => row.id)).toEqual([b.id, a.id]);
      expect(page[0]).toEqual({
        id: b.id, productId: PRODUCT, ticketIds: [OTHER_TICKET], ownerTeamId: HELP_DESK, state: 'IN_PROGRESS', teamId: TECH.id, level: 2, takerId: SPECIALIST, redirectCount: 0,
        openedAt: b.toSnapshot().openedAt, legStartedAt: b.toSnapshot().openedAt, levelSla: null, levelSlaDueKey: NO_LEVEL_SLA_DUE, closedAt: null,
      });
      expect((await world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 5, after: { dueKey: NO_LEVEL_SLA_DUE, id: b.id } })).map((row) => row.id)).toEqual([a.id]);
      expect((await world.queue.page({ scope: { teamIds: [TECH.id] }, states: [EscalationState.PENDING], limit: 5, after: undefined })).map((row) => row.id)).toEqual([a.id]);
      expect((await world.queue.page({ scope: { teamIds: [DEV.id] }, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined })).map((row) => [row.id, row.level, row.redirectCount])).toEqual([[c.id, 3, 1]]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined }))).toEqual([]);

      // Ids in any spelling of the same UUID read the same page; text that is no UUID reads nothing (never a fault).
      expect((await world.queue.page({ scope: { teamIds: [TECH.id.toUpperCase()] }, states: OPEN_ESCALATION_STATES, limit: 5, after: { dueKey: NO_LEVEL_SLA_DUE, id: b.id.toUpperCase() } })).map((row) => row.id)).toEqual([a.id]);
      expect(await world.queue.page({ scope: { teamIds: ['not-a-uuid'] }, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined })).toEqual([]);
      expect(await world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 5, after: { dueKey: NO_LEVEL_SLA_DUE, id: 'not-a-uuid' } })).toEqual([]);
    });

    // ADR-0056 §5: the open escalations of a help desk's tickets, those waiting for it first, then the others, the oldest first in each group.
    it('pages the open escalations of help desk tickets, awaiting information first, oldest first, after a cursor of either group', async () => {
      const [a, b, c, closed] = [anEscalation(), anEscalation(OTHER_TICKET), anEscalation(TICKET), anEscalation(OTHER_TICKET)];
      expectOk(b.take(ctxOf(SPECIALIST)));
      expectOk(b.requestInformation('Which card?', ctxOf(SPECIALIST)));
      expectOk(closed.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
      for (const escalation of [a, b, c, closed]) await saved(escalation);
      const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
      const page = (query: Partial<Parameters<typeof world.queue.helpDeskPage>[0]>) => world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined, ...query });

      expect(ids(await page({}))).toEqual([b.id, a.id, c.id]);
      expect(ids(await page({ limit: 1 }))).toEqual([b.id, a.id]);
      expect(ids(await page({ after: { awaiting: true, dueKey: NO_LEVEL_SLA_DUE, id: b.id } }))).toEqual([a.id, c.id]);
      expect(ids(await page({ after: { awaiting: false, dueKey: NO_LEVEL_SLA_DUE, id: a.id } }))).toEqual([c.id]);
      expect(ids(await page({ ticketIds: [TICKET] }))).toEqual([a.id, c.id]);
      expect(await page({ ticketIds: [] })).toEqual([]);
      expect(await page({ ownerTeamIds: [TECH.id] })).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => page({}))).toEqual([]);
    });

    // ADR-0062 §1-2: «Derivé yo», the escalations an agent opened, open in the order of the help desk, closed the most recently closed first.
    describe('the escalations an agent opened', () => {
      const PARTNER = '00000000-0000-7000-8000-00000000a003';
      const OTHER_DESK = '00000000-0000-7000-8000-0000000000c5';
      const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
      /** In the order of opening; closed 10 minutes apart: returned, resolved, returned (the last one opened first). */
      const seed = async () => {
        const open = anEscalation();
        const partners = anEscalation(TICKET, null, PARTNER);
        const waiting = anEscalation(OTHER_TICKET);
        expectOk(waiting.take(ctxOf(SPECIALIST)));
        expectOk(waiting.requestInformation('Which card?', ctxOf(SPECIALIST)));
        const [closedFirst, closedSecond, closedLast, partnersClosed, otherDesk] = [anEscalation(), anEscalation(OTHER_TICKET), anEscalation(), anEscalation(TICKET, null, PARTNER), anEscalation(TICKET, null, HELPER, OTHER_DESK)];
        for (const escalation of [open, partners, waiting]) await saved(escalation);
        clock.advance({ minutes: 10 });
        expectOk(closedLast.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        expectOk(partnersClosed.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        expectOk(otherDesk.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        clock.advance({ minutes: 10 });
        expectOk(closedSecond.take(ctxOf(SPECIALIST)));
        expectOk(closedSecond.resolve('Deployed a fix', ctxOf(SPECIALIST)));
        clock.advance({ minutes: 10 });
        expectOk(closedFirst.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        for (const escalation of [closedFirst, closedSecond, closedLast, partnersClosed, otherDesk]) await saved(escalation);
        return { open: open.id, waiting: waiting.id, closedFirst: closedFirst.id, closedSecond: closedSecond.id, closedLast: closedLast.id };
      };
      const closed = (query: Partial<Parameters<typeof world.queue.closedPage>[0]>) => world.queue.closedPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: HELPER, states: CLOSED_ESCALATION_STATES, limit: 5, after: undefined, ...query });

      it('pages the open escalations an agent opened in the groups of the help desk, and none of another agent', async () => {
        const { open, waiting } = await seed();
        const page = (query: Partial<Parameters<typeof world.queue.helpDeskPage>[0]>) => world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: HELPER, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined, ...query });
        expect(ids(await page({}))).toEqual([waiting, open]);
        expect(ids(await page({ limit: 1 }))).toEqual([waiting, open]);
        expect(ids(await page({ after: { awaiting: true, dueKey: NO_LEVEL_SLA_DUE, id: waiting } }))).toEqual([open]);
        expect(await page({ openedBy: SPECIALIST })).toEqual([]);
        expect(await page({ openedBy: 'not-an-id' })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => page({}))).toEqual([]);
      });

      it('pages the closed escalations an agent opened, the most recently closed first, with when they closed, after a cursor', async () => {
        const { closedFirst, closedSecond, closedLast } = await seed();
        const rows = await closed({});
        expect(rows.map((row) => [row.id, row.state, row.closedAt])).toEqual([
          [closedFirst, 'RETURNED', new Date('2026-01-01T00:30:00.000Z')],
          [closedSecond, 'RESOLVED', new Date('2026-01-01T00:20:00.000Z')],
          [closedLast, 'RETURNED', new Date('2026-01-01T00:10:00.000Z')],
        ]);
        expect(ids(await closed({ limit: 1 }))).toEqual([closedFirst, closedSecond]);
        expect(ids(await closed({ after: { closedAt: new Date('2026-01-01T00:20:00.000Z'), id: closedSecond.toUpperCase() } }))).toEqual([closedLast]);
        expect(ids(await closed({ ownerTeamIds: [HELP_DESK, OTHER_DESK] }))).toHaveLength(4);
        expect(await closed({ ownerTeamIds: [] })).toEqual([]);
        expect(await closed({ openedBy: SPECIALIST })).toEqual([]);
        expect(await closed({ openedBy: 'not-an-id' })).toEqual([]);
        expect(await closed({ after: { closedAt: new Date('2026-01-01T00:20:00.000Z'), id: 'not-an-id' } })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => closed({}))).toEqual([]);
      });

      it('breaks a tie on the closing instant by the newest id first', async () => {
        const [a, b] = [anEscalation(), anEscalation(OTHER_TICKET)];
        clock.advance({ minutes: 10 });
        for (const escalation of [a, b]) expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        for (const escalation of [a, b]) await saved(escalation);
        expect(ids(await closed({}))).toEqual([b.id, a.id]);
        expect(ids(await closed({ after: { closedAt: new Date('2026-01-01T00:10:00.000Z'), id: b.id } }))).toEqual([a.id]);
      });
    });

    // ADR-0129 §6: the queue of every team of a product, the closed escalations after the open ones, and the counts of each state.
    describe('the queues of several teams, the closed ones and the counts (ADR-0129 §6)', () => {
      const OTHER_PRODUCT_TEAM = { id: '00000000-0000-7000-8000-0000000000c9', productId: '00000000-0000-7000-8000-0000000000ab', level: 2 };
      const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
      const ALL = [...OPEN_ESCALATION_STATES, ...CLOSED_ESCALATION_STATES];
      /** At TECH: pending `a`, taken `b`, waiting `c`; closed 10 minutes apart: returned `d`, then resolved `e`. At DEV (redirected): `f`. At another product: `x`. */
      const seed = async () => {
        const [a, b, c, d, e, f] = [anEscalation(), anEscalation(OTHER_TICKET), anEscalation(), anEscalation(), anEscalation(OTHER_TICKET), anEscalation(TICKET, null, SPECIALIST)];
        expectOk(b.take(ctxOf(SPECIALIST)));
        expectOk(c.take(ctxOf(SPECIALIST)));
        expectOk(c.requestInformation('Which card?', ctxOf(SPECIALIST)));
        expectOk(f.redirect(DEV, 'Code', ctxOf(SPECIALIST)));
        const x = expectOk(Escalation.open({ productId: OTHER_PRODUCT_TEAM.productId, ownerTeamId: HELP_DESK, ticketId: OTHER_TICKET, windowKey: null, target: OTHER_PRODUCT_TEAM, reason: 'Login fails', summary: 'Jane cannot log in' }, ctxOf(HELPER)));
        for (const escalation of [a, b, c, d, e, f, x]) await saved(escalation);
        clock.advance({ minutes: 10 });
        const returned = (await world.repository.findById(d.id)).unwrap();
        expectOk(returned.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        await saved(returned);
        clock.advance({ minutes: 10 });
        const resolved = (await world.repository.findById(e.id)).unwrap();
        expectOk(resolved.take(ctxOf(SPECIALIST)));
        expectOk(resolved.resolve('Deployed a fix', ctxOf(SPECIALIST)));
        await saved(resolved);
        return { a: a.id, b: b.id, c: c.id, d: d.id, e: e.id, f: f.id, x: x.id };
      };
      const closedAt = (minutes: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + minutes * 60_000);

      it('reads the open escalations at some teams, or at every team of a product, newest first, and none of another product or tenant', async () => {
        const { a, b, c, f } = await seed();
        const page = (scope: Parameters<typeof world.queue.page>[0]['scope'], query: Partial<Parameters<typeof world.queue.page>[0]> = {}) => world.queue.page({ scope, states: OPEN_ESCALATION_STATES, limit: 10, after: undefined, ...query });
        expect(ids(await page({ teamIds: [TECH.id] }))).toEqual([c, b, a]);
        expect(ids(await page({ teamIds: [TECH.id, DEV.id] }))).toEqual([f, c, b, a].sort((p, q) => (p < q ? 1 : -1)));
        expect(ids(await page({ productId: PRODUCT }))).toEqual([f, c, b, a].sort((p, q) => (p < q ? 1 : -1)));
        expect(ids(await page({ teamIds: [TECH.id, DEV.id] }, { limit: 2 }))).toHaveLength(3); // one more than asked: there is a next page
        expect(ids(await page({ teamIds: [TECH.id], }, { states: [EscalationState.PENDING] }))).toEqual([a]);
        expect(await page({ teamIds: [OTHER_PRODUCT_TEAM.id] }, { states: ALL.slice(0, 3) })).toHaveLength(1);
        expect(await page({ productId: 'not-a-uuid' })).toEqual([]);
        expect(await page({ teamIds: [TECH.id, 'not-a-uuid'] })).toEqual([]);
        expect(await page({ teamIds: [] })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => page({ productId: PRODUCT }))).toEqual([]);
      });

      it('reads the closed escalations of a queue, the most recently closed first, after a cursor, and none of the open ones', async () => {
        const { d, e } = await seed();
        const closed = (scope: Parameters<typeof world.queue.closedQueuePage>[0]['scope'], query: Partial<Parameters<typeof world.queue.closedQueuePage>[0]> = {}) =>
          world.queue.closedQueuePage({ scope, states: CLOSED_ESCALATION_STATES, limit: 10, after: undefined, ...query });
        expect((await closed({ teamIds: [TECH.id] })).map((row) => [row.id, row.state, row.closedAt])).toEqual([[e, 'RESOLVED', closedAt(20)], [d, 'RETURNED', closedAt(10)]]);
        expect(ids(await closed({ productId: PRODUCT }))).toEqual([e, d]);
        expect(ids(await closed({ productId: PRODUCT }, { limit: 1 }))).toEqual([e, d]);
        expect(ids(await closed({ productId: PRODUCT }, { states: [EscalationState.RETURNED] }))).toEqual([d]);
        expect(ids(await closed({ teamIds: [TECH.id.toUpperCase()] }, { after: { closedAt: closedAt(20), id: e.toUpperCase() } }))).toEqual([d]);
        expect(await closed({ teamIds: [DEV.id] })).toEqual([]);
        expect(await closed({ productId: PRODUCT }, { after: { closedAt: closedAt(20), id: 'not-a-uuid' } })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => closed({ productId: PRODUCT }))).toEqual([]);
      });

      it('reads the closed escalations of «Todas» and «Asignadas a mí» by the help desk team and the tickets, whoever opened them', async () => {
        const { d, e } = await seed();
        const closed = (query: Partial<Parameters<typeof world.queue.closedPage>[0]> = {}) =>
          world.queue.closedPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: CLOSED_ESCALATION_STATES, limit: 10, after: undefined, ...query });
        expect(ids(await closed())).toEqual([e, d]);
        expect(ids(await closed({ ticketIds: [TICKET] }))).toEqual([d]);
        expect(await closed({ ticketIds: [] })).toEqual([]);
        expect(ids(await closed({ states: [EscalationState.RESOLVED] }))).toEqual([e]);
        expect(ids(await closed({ after: { closedAt: closedAt(20), id: e } }))).toEqual([d]);
        expect(await closed({ ownerTeamIds: [TECH.id] })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => closed())).toEqual([]);
      });

      it('reads only the asked open states of a help desk, and the waiting group alone when only that one is asked', async () => {
        const { a, b, c } = await seed();
        const page = (states: Parameters<typeof world.queue.helpDeskPage>[0]['states']) => world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states, limit: 10, after: undefined });
        expect(ids(await page([EscalationState.AWAITING_INFORMATION]))).toEqual([c]);
        expect(ids(await page([EscalationState.IN_PROGRESS]))).toEqual([b]);
        expect(ids(await page([EscalationState.PENDING]))).toContain(a);
        expect(await page([])).toEqual([]);
      });

      it('counts each state of a queue, stopping at the cap, with the filters of its page and nothing of another product or tenant', async () => {
        await seed();
        const count = (scope: Parameters<typeof world.queue.countQueue>[0]['scope'], cap = 1000, states: readonly EscalationState[] = ALL) => world.queue.countQueue({ scope, states, cap });
        expect(await count({ teamIds: [TECH.id] })).toEqual([{ state: 'PENDING', count: 1 }, { state: 'IN_PROGRESS', count: 1 }, { state: 'AWAITING_INFORMATION', count: 1 }, { state: 'RESOLVED', count: 1 }, { state: 'RETURNED', count: 1 }]);
        expect((await count({ productId: PRODUCT })).map((row) => row.count)).toEqual([2, 1, 1, 1, 1]); // `f` is at DEV, in the same product
        expect(await count({ productId: PRODUCT }, 1, [EscalationState.PENDING, EscalationState.RESOLVED])).toEqual([{ state: 'PENDING', count: 1 }, { state: 'RESOLVED', count: 1 }]); // two pending, counted up to the cap
        expect(await count({ teamIds: [TECH.id] }, 1000, [EscalationState.RETURNED])).toEqual([{ state: 'RETURNED', count: 1 }]);
        expect((await count({ productId: 'not-a-uuid' })).map((row) => row.count)).toEqual([0, 0, 0, 0, 0]);
        expect((await inTenant(OTHER_TENANT_ID, () => count({ productId: PRODUCT }))).map((row) => row.count)).toEqual([0, 0, 0, 0, 0]);
      });

      it('reads and counts only what an agent holds on the current leg, assigned or taken, never what they held on an earlier leg (ADR-0134 §1)', async () => {
        const { a, b, c, e } = await seed();
        const assigned = (await world.repository.findById(a)).unwrap();
        expectOk(assigned.assign(SPECIALIST, ctxOf(SPECIALIST)));
        await saved(assigned);
        const earlier = anEscalation(OTHER_TICKET);
        expectOk(earlier.take(ctxOf(SPECIALIST)));
        expectOk(earlier.redirect(DEV, 'Code', ctxOf(SPECIALIST)));
        await saved(earlier);
        const page = (holderId: string, scope: Parameters<typeof world.queue.page>[0]['scope'] = { productId: PRODUCT }) => world.queue.page({ scope, holderId, states: OPEN_ESCALATION_STATES, limit: 10, after: undefined });
        expect(ids(await page(SPECIALIST))).toEqual([c, b, a]);
        expect(ids(await page(SPECIALIST.toUpperCase(), { teamIds: [TECH.id] }))).toEqual([c, b, a]);
        expect(ids(await page(SPECIALIST, { teamIds: [DEV.id] }))).toEqual([]);
        expect(await page(HELPER)).toEqual([]);
        expect(await page('not-a-uuid')).toEqual([]);
        expect(ids(await world.queue.closedQueuePage({ scope: { teamIds: [TECH.id] }, holderId: SPECIALIST, states: CLOSED_ESCALATION_STATES, limit: 10, after: undefined }))).toEqual([e]);
        const counts = async (holderId: string) => (await world.queue.countQueue({ scope: { productId: PRODUCT }, holderId, states: ALL, cap: 1000 })).map((row) => row.count);
        expect(await counts(SPECIALIST)).toEqual([1, 1, 1, 1, 0]);
        expect(await counts('not-a-uuid')).toEqual([0, 0, 0, 0, 0]);
        expect(await inTenant(OTHER_TENANT_ID, () => page(SPECIALIST))).toEqual([]);
      });

      it('counts each state of «Mis derivaciones» with the help desk teams, the tickets and the opener of its list', async () => {
        await seed();
        const count = (query: Partial<Parameters<typeof world.queue.countHelpDesk>[0]> = {}) => world.queue.countHelpDesk({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: ALL, cap: 1000, ...query });
        const counts = async (query?: Parameters<typeof count>[0]) => (await count(query)).map((row) => row.count);
        expect(await counts()).toEqual([3, 1, 1, 1, 1]); // `x` of another product shares the help desk id in this fixture: it is the help desk's escalation too
        expect(await counts({ ticketIds: [TICKET] })).toEqual([2, 0, 1, 0, 1]);
        expect(await counts({ ticketIds: [] })).toEqual([0, 0, 0, 0, 0]);
        expect(await counts({ openedBy: SPECIALIST })).toEqual([1, 0, 0, 0, 0]);
        expect(await counts({ openedBy: 'not-an-id' })).toEqual([0, 0, 0, 0, 0]);
        expect(await counts({ ownerTeamIds: [TECH.id] })).toEqual([0, 0, 0, 0, 0]);
        expect(await counts({ cap: 1 })).toEqual([1, 1, 1, 1, 1]);
        expect(await inTenant(OTHER_TENANT_ID, () => counts())).toEqual([0, 0, 0, 0, 0]);
      });
    });

    describe('the order by SLA urgency (product decision of 2026-10-16)', () => {
      /** Opened at the same instant: a clock to take of `takeMinutes` is due that many minutes after the opening. */
      const withTake = (takeMinutes: number, ticketId = TICKET): Escalation => {
        const escalation = anEscalation(ticketId);
        escalation.startLevelSla({ policyId: null, priority: 'NORMAL', targets: { takeMinutes, resolveMinutes: 1080 }, calendar: EVERY_MINUTE }, ctxOf(HELPER));
        return escalation;
      };
      /** In the order of opening (UUIDv7): two clocks due at the same instant, rows without a running clock among them, one suspended (the SLA off). */
      const seed = async () => {
        const a = withTake(120);
        const b = anEscalation();
        const c = withTake(60);
        const d = withTake(120);
        const e = anEscalation(OTHER_TICKET);
        const f = withTake(30);
        expect(f.followLevelSlaSwitch(false)).toBe(true);
        const g = withTake(10); // taken (its time to take met), then waiting for information (its time to resolve paused): no clock runs
        expectOk(g.take(ctxOf(SPECIALIST)));
        expectOk(g.requestInformation('Which card?', ctxOf(SPECIALIST)));
        g.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
        for (const escalation of [a, b, c, d, e, f, g]) await saved(escalation);
        return { a: a.id, b: b.id, c: c.id, d: d.id, e: e.id, f: f.id, g: g.id };
      };
      const walk = async (read: (after: { dueKey: Date; id: string; awaiting: boolean } | undefined) => Promise<readonly { id: string; levelSlaDueKey: Date; state: string }[]>): Promise<string[]> => {
        const seen: string[] = [];
        let after: { dueKey: Date; id: string; awaiting: boolean } | undefined;
        for (let pages = 0; pages < 20; pages += 1) {
          const rows = await read(after);
          const [row] = rows;
          if (row === undefined) return seen;
          seen.push(row.id);
          if (rows.length < 2) return seen;
          after = { dueKey: row.levelSlaDueKey, id: row.id, awaiting: row.state === 'AWAITING_INFORMATION' };
        }
        throw new Error('the pages never ended');
      };

      it('puts the queue of a team by the nearest running due first, the newest first on a tie, and those without one last, newest first', async () => {
        const { a, b, c, d, e, f, g } = await seed();
        const rows = await world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 10, after: undefined });
        expect(rows.map((row) => row.id)).toEqual([c, d, a, g, f, e, b]);
        const opened = (await world.repository.findById(c)).unwrap().toSnapshot().openedAt.getTime();
        expect(rows.map((row) => row.levelSlaDueKey)).toEqual([60, 120, 120].map((m) => new Date(opened + m * 60_000)).concat([NO_LEVEL_SLA_DUE, NO_LEVEL_SLA_DUE, NO_LEVEL_SLA_DUE, NO_LEVEL_SLA_DUE]));
        // a page at a time, one row each, keyed on (due key, id): every row once, in the same order, across the tie and into the rows without a clock
        expect(await walk((after) => world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 1, after }))).toEqual([c, d, a, g, f, e, b]);
        expect((await world.queue.page({ scope: { teamIds: [TECH.id] }, states: [EscalationState.PENDING], limit: 10, after: undefined })).map((row) => row.id)).toEqual([c, d, a, f, e, b]);
      });

      it('puts each group of a help desk by the nearest running due first, the oldest first on a tie, and those without one last, oldest first', async () => {
        const { a, b, c, d, e, f, g } = await seed();
        const page = (limit: number, after: HelpDeskPagePosition | undefined) => world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined, states: OPEN_ESCALATION_STATES, limit, after });
        expect((await page(10, undefined)).map((row) => row.id)).toEqual([g, c, a, d, b, e, f]);
        expect(await walk((after) => page(1, after))).toEqual([g, c, a, d, b, e, f]);
        expect((await world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: [OTHER_TICKET], openedBy: undefined, states: OPEN_ESCALATION_STATES, limit: 10, after: undefined })).map((row) => row.id)).toEqual([e]);
      });

      it('rewrites the due key on the save that changes the clocks or follows the SLA switch', async () => {
        const { c, f } = await seed();
        const taken = (await world.repository.findById(c)).unwrap();
        expectOk(taken.take(ctxOf(SPECIALIST)));
        taken.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
        await saved(taken);
        const back = (await world.repository.findById(f)).unwrap();
        expect(back.followLevelSlaSwitch(true)).toBe(true);
        await saved(back);
        const rows = await world.queue.page({ scope: { teamIds: [TECH.id] }, states: OPEN_ESCALATION_STATES, limit: 10, after: undefined });
        const keyOf = (id: string) => rows.find((row) => row.id === id)?.levelSlaDueKey;
        expect(keyOf(c)).toEqual(taken.levelSla?.resolve.dueAt); // its time to resolve now
        expect(keyOf(f)).toEqual(back.levelSla?.take?.dueAt);
        expect(rows[0]?.id).toBe(f); // 30 minutes: the nearest now
      });
    });
  });

  // ADR-0065 §2: the escalations a deactivated agent took that are still open (PENDING, IN_PROGRESS or AWAITING_INFORMATION: a pending one may have a holder, ADR-0130 §4): what a release walks.
  describe('the walk over what a deactivated agent took (ADR-0065)', () => {
    it('finds the escalations an agent took in any leg that are still open, in id order after a cursor', async () => {
      const OTHER = '00000000-0000-7000-8000-00000000a003';
      const takenBy = (agentId: string, act: (escalation: Escalation) => void = () => undefined): Escalation => {
        const escalation = anEscalation();
        expectOk(escalation.take(ctxOf(agentId)));
        act(escalation);
        return escalation;
      };
      const working = takenBy(SPECIALIST);
      const waiting = takenBy(SPECIALIST, (escalation) => expectOk(escalation.requestInformation('Which browser?', ctxOf(SPECIALIST))));
      const takenAgainElsewhere = takenBy(SPECIALIST, (escalation) => {
        expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
        expectOk(escalation.take(ctxOf(OTHER)));
      }); // an earlier leg of theirs: still answered, the use case checks the current leg
      const redirected = takenBy(SPECIALIST, (escalation) => expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)))); // PENDING at DEV, taken by them on its first leg: still walked
      const resolved = takenBy(SPECIALIST, (escalation) => expectOk(escalation.resolve('Fixed', ctxOf(SPECIALIST))));
      const someoneElses = takenBy(OTHER);
      for (const escalation of [working, waiting, takenAgainElsewhere, redirected, resolved, someoneElses, anEscalation()]) await saved(escalation);
      const ids = [working, waiting, takenAgainElsewhere, redirected].map((escalation) => escalation.id).sort();

      expect(await world.repository.findIdsTakenBy(SPECIALIST, 10)).toEqual(ids);
      expect(await world.repository.findIdsTakenBy(SPECIALIST, 2)).toEqual(ids.slice(0, 2));
      expect(await world.repository.findIdsTakenBy(SPECIALIST, 10, ids[0])).toEqual(ids.slice(1));
      expect(await world.repository.findIdsTakenBy(SPECIALIST.toUpperCase(), 10)).toEqual(ids);
      expect(await world.repository.findIdsTakenBy(OTHER, 10)).toEqual([takenAgainElsewhere.id, someoneElses.id].sort());
      expect(await world.repository.findIdsTakenBy('not-an-id', 10)).toEqual([]);
      expect(await world.repository.findIdsTakenBy(SPECIALIST, 10, 'not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findIdsTakenBy(SPECIALIST, 10))).toEqual([]);
    });
  });

  describe('the SLA switch walk (ADR-0058 §8)', () => {
    it('finds the open escalations of a product with clocks that do not follow the switch, in id order after a cursor', async () => {
      const withClocks = (act: (escalation: Escalation) => void = () => undefined): Escalation => {
        const escalation = anEscalation();
        escalation.startLevelSla({ policyId: null, priority: 'NORMAL', targets: { takeMinutes: 240, resolveMinutes: 1080 }, calendar: EVERY_MINUTE }, ctxOf(HELPER));
        act(escalation);
        return escalation;
      };
      const running = [withClocks(), withClocks()];
      const suspended = withClocks((escalation) => escalation.followLevelSlaSwitch(false));
      const closed = withClocks((escalation) => expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))));
      for (const escalation of [...running, suspended, closed, anEscalation()]) await saved(escalation); // the last one has no clocks
      const [first, second] = running.map((escalation) => escalation.id).sort();

      expect(await world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, false, 10)).toEqual([first, second]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, false, 1)).toEqual([first]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, false, 10, first)).toEqual([second]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, true, 10)).toEqual([suspended.id]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending('00000000-0000-7000-8000-0000000000ab', false, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending('not-an-id', false, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, false, 10, 'not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findIdsWithLevelSlaSwitchPending(PRODUCT, false, 10))).toEqual([]);
    });

    // ADR-0136 §3: only the CURRENT leg counts, and only a take nobody met, that is not stopped, whose suspension does not follow the switch of its team.
    it('finds the open escalations whose current leg does not follow the take switch of its team yet, paged, only for the product (ADR-0136 §3)', async () => {
      const terms = { policyId: null, priority: 'NORMAL' as const, targets: { takeMinutes: 240, resolveMinutes: 1080 }, calendar: EVERY_MINUTE };
      let counter = 0;
      const nextTicket = (): string => `00000000-0000-7000-8000-${String((counter += 1)).padStart(12, '0')}`;
      const withClocks = (act: (escalation: Escalation) => void = () => undefined, measureTake = true): Escalation => {
        const escalation = anEscalation(nextTicket());
        escalation.startLevelSla({ ...terms, measureTake }, ctxOf(HELPER));
        act(escalation);
        return escalation;
      };
      const suspend = (escalation: Escalation): void => {
        expect(escalation.followTakeSwitch(false)).toBe(true);
        escalation.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
      };
      const pendingTech = withClocks();
      const suspendedTech = withClocks(suspend);
      const taken = withClocks((escalation) => {
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        escalation.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
      });
      const closed = withClocks((escalation) => expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))));
      const withoutTake = withClocks(() => undefined, false);
      const noClocks = anEscalation(nextTicket());
      const atDev = withClocks((escalation) => {
        expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
        escalation.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
        escalation.startLevelSla(terms, ctxOf(SPECIALIST));
      });
      // The old leg keeps a suspended take, the current one at DEV runs it: only the current leg counts.
      const redirected = withClocks((escalation) => {
        suspend(escalation);
        expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
        escalation.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
        escalation.startLevelSla(terms, ctxOf(SPECIALIST));
      });
      const all = [pendingTech, suspendedTech, taken, closed, withoutTake, noClocks, atDev, redirected];
      const ids = new Set(all.map((escalation) => escalation.id));
      expect(ids.size).toBe(all.length);
      for (const escalation of all) await saved(escalation);
      const pending = (off: readonly string[], limit = 10, after?: string, product = PRODUCT) => world.repository.findIdsWithTakeSwitchPending(product, off, limit, after);

      expect(await pending([TECH.id])).toEqual([pendingTech.id]); // to suspend: the take of the team's pending leg; not the taken, closed, missing or other-team ones
      expect(await pending([])).toEqual([suspendedTech.id]); // to resume: the suspended one, not the stale suspension of the old leg of `redirected`
      expect(await pending([TECH.id.toUpperCase()])).toEqual([pendingTech.id]);
      expect(await pending([DEV.id])).toEqual([suspendedTech.id, atDev.id, redirected.id].sort()); // DEV legs to suspend, and the suspended leg of TECH, which measures it again
      expect(await pending([DEV.id, TECH.id])).toEqual([pendingTech.id, atDev.id, redirected.id].sort());
      const three = [pendingTech.id, atDev.id, redirected.id].sort();
      expect(await pending([DEV.id, TECH.id], 1)).toEqual([three[0]]);
      expect(await pending([DEV.id, TECH.id], 10, three[0])).toEqual([three[1], three[2]]);
      expect(await pending([TECH.id], 10, undefined, '00000000-0000-7000-8000-0000000000ab')).toEqual([]);
      expect(await pending([TECH.id], 10, undefined, 'not-an-id')).toEqual([]);
      expect(await pending([TECH.id], 10, 'not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => pending([TECH.id]))).toEqual([]);

      // Idempotent: once the escalation follows the switch, the store no longer answers it.
      const followed = (await world.repository.findById(pendingTech.id)).unwrap();
      expect(followed.followTakeSwitch(false)).toBe(true);
      expectOk(await world.repository.save(followed));
      expect(await pending([TECH.id])).toEqual([]);
      expect(await pending([])).toEqual([pendingTech.id, suspendedTech.id].sort());
    });
  });
}
