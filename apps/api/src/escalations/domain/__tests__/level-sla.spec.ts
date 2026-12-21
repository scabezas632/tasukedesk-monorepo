import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { SlaClockState } from '../../../shared/kernel/sla-clock.js';
import type { SlaClockSnapshot } from '../../../shared/kernel/sla-clock.js';
import { Escalation, levelSlaDueKeyOf } from '../escalation.js';
import type { EscalationTarget } from '../escalation.js';
import { calendarWithHistory, keptLegSla, lastCalendarChangeOf, levelBreachAtOf, liveTakeOf, nearestRunningDueOf, NO_LEVEL_SLA_DUE, startedLegSla } from '../level-sla.js';
import type { LegPlace, LegSlaSnapshot, LegSlaTerms } from '../level-sla.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const DEV: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const EVERY_MINUTE = BusinessCalendar.create({
  timeZone: 'UTC',
  weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY },
}).unwrap();
/** 2026-01-01 is a Thursday: weekdays 09:00 to 18:00 in UTC. */
const OFFICE_HOURS = BusinessCalendar.create({
  timeZone: 'UTC',
  weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }], TUESDAY: [{ start: '09:00', end: '18:00' }], WEDNESDAY: [{ start: '09:00', end: '18:00' }], THURSDAY: [{ start: '09:00', end: '18:00' }], FRIDAY: [{ start: '09:00', end: '18:00' }], SATURDAY: [], SUNDAY: [] },
}).unwrap();

const at = (minutes: number): Date => new Date(new Date('2026-01-01T00:00:00.000Z').getTime() + minutes * 60_000);

describe('the level SLA of an escalation (ADR-0058 §6, ADR-0059)', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  const ctxOf = (agentId: string): DomainContext =>
    new DefaultDomainContextFactory(clock, ids).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] },
    });
  const helpDesk = (): DomainContext => ctxOf(HELPER);
  const specialist = (): DomainContext => ctxOf(SPECIALIST);
  const terms = (takeMinutes = 30, resolveMinutes = 240, priority: LegSlaTerms['priority'] = 'URGENT'): LegSlaTerms => ({ policyId: null, priority, targets: { takeMinutes, resolveMinutes }, calendar: EVERY_MINUTE });

  beforeEach(() => {
    clock = new FakeClock(at(0));
    ids = new FakeIdGenerator();
  });

  const opened = (target: EscalationTarget = TECH): Escalation =>
    expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target, reason: 'Login fails', summary: 'Since Monday' }, helpDesk()));
  const withClocks = (legTerms: LegSlaTerms = terms()): Escalation => {
    const escalation = opened();
    expect(escalation.startLevelSla(legTerms, helpDesk())).toBe(true);
    return escalation;
  };
  const advance = (minutes: number): void => clock.advance({ minutes });

  it('has no clocks until they are started', () => {
    expect(opened().levelSla).toBeNull();
  });

  it('starts both clocks of the current leg when it reached its level, with the targets of its level and the ticket priority', () => {
    const escalation = withClocks({ ...terms(), policyId: '00000000-0000-7000-8000-00000000f0a1' });
    expect(escalation.levelSla).toEqual({
      policyId: '00000000-0000-7000-8000-00000000f0a1', // ADR-0060: the policy the targets came from
      priority: 'URGENT',
      take: { targetMinutes: 30, elapsedMinutes: 0, state: SlaClockState.RUNNING, since: at(0), dueAt: at(30), breachedAt: null, metAt: null },
      resolve: { targetMinutes: 240, elapsedMinutes: 0, state: SlaClockState.RUNNING, since: at(0), dueAt: at(240), breachedAt: null, metAt: null },
      takeSuspended: false,
      rounds: { TAKE: { AT_RISK: 0, BREACHED: 0 }, RESOLVE: { AT_RISK: 0, BREACHED: 0 } },
    });
  });

  it('counts from the start of the leg, not from when the clocks are started', () => {
    const escalation = opened();
    advance(10);
    escalation.startLevelSla(terms(), helpDesk());
    expect(escalation.levelSla?.take?.dueAt).toEqual(at(30));
  });

  it('never starts the clocks twice, nor on a closed escalation', () => {
    const escalation = withClocks();
    expect(escalation.startLevelSla(terms(60), helpDesk())).toBe(false);
    expect(escalation.levelSla?.take?.targetMinutes).toBe(30);
    const returned = opened();
    expectOk(returned.returnToHelpDesk('Not ours', specialist()));
    expect(returned.startLevelSla(terms(), helpDesk())).toBe(false);
    expect(returned.levelSla).toBeNull();
  });

  it('never starts clocks over stored ones the store could not read (B5), and a redirected leg starts its own', () => {
    const stored = opened().toSnapshot();
    const [leg] = stored.legs;
    if (leg === undefined) throw new Error('opened with one leg');
    const escalation = Escalation.fromSnapshot({ ...stored, legs: [{ ...leg, slaUnreadable: true }] });
    expect(escalation.startLevelSla(terms(), helpDesk())).toBe(false);
    expect(escalation.levelSla).toBeNull();
    expect(escalation.toSnapshot().legs[0]?.slaUnreadable).toBe(true);
    expectOk(escalation.redirect(BILLING, 'Billing owns it', specialist()));
    expect(escalation.startLevelSla(terms(), specialist())).toBe(true);
  });

  it('meets the time to take when a member takes it, and the time to resolve keeps running', () => {
    const escalation = withClocks();
    advance(20);
    expectOk(escalation.take(specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    const sla = escalation.levelSla;
    expect(sla?.take).toMatchObject({ state: SlaClockState.STOPPED, elapsedMinutes: 20, metAt: at(20), breachedAt: null });
    expect(sla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, dueAt: at(240) });
  });

  it('records a late take as met after its breach', () => {
    const escalation = withClocks();
    advance(45);
    expectOk(escalation.take(specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    expect(escalation.levelSla?.take).toMatchObject({ metAt: at(45), breachedAt: at(30) });
  });

  it('pauses the time to resolve while it waits for information, and resumes it with the time it had when answered', () => {
    const escalation = withClocks();
    advance(10);
    expectOk(escalation.take(specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    advance(50);
    expectOk(escalation.requestInformation('Which account?', specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, elapsedMinutes: 60, dueAt: null });
    advance(120);
    expectOk(escalation.provideInformation('ACME', helpDesk()));
    escalation.keepLevelSla(EVERY_MINUTE, helpDesk());
    expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, elapsedMinutes: 60, since: at(180), dueAt: at(360) });
  });

  // ADR-0065 §2: a release takes the taker away, never the take: the time to take stays met and the time to resolve goes on as it was.
  describe('a release (ADR-0065)', () => {
    const system = (): DomainContext => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } });

    it('keeps the time to take met and the time to resolve running, and a new take changes neither', () => {
      const escalation = withClocks();
      advance(20);
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      advance(100);
      expectOk(escalation.release(system()));
      escalation.keepLevelSla(EVERY_MINUTE, system());
      expect(escalation.levelSla?.take).toMatchObject({ state: SlaClockState.STOPPED, metAt: at(20), breachedAt: null });
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, dueAt: at(240) });
      advance(30);
      expectOk(escalation.take(ctxOf(HELPER)));
      escalation.keepLevelSla(EVERY_MINUTE, helpDesk());
      expect(escalation.levelSla?.take).toMatchObject({ metAt: at(20) });
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, dueAt: at(240) });
    });

    it('keeps the time to resolve paused while the released escalation waits for information, and runs it again from the answer', () => {
      const escalation = withClocks();
      advance(10);
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      advance(50);
      expectOk(escalation.requestInformation('Which account?', specialist()));
      advance(30);
      expectOk(escalation.release(system()));
      escalation.keepLevelSla(EVERY_MINUTE, system());
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, elapsedMinutes: 60, dueAt: null });
      advance(90);
      expectOk(escalation.provideInformation('ACME', helpDesk()));
      escalation.keepLevelSla(EVERY_MINUTE, helpDesk());
      expect(escalation.state).toBe('PENDING');
      expect(escalation.levelSla?.take).toMatchObject({ metAt: at(10) });
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, elapsedMinutes: 60, since: at(180), dueAt: at(360) });
    });
  });

  describe('information waits are clamped to the end of the leg (B7)', () => {
    it.each<[string, LegPlace, Partial<SlaClockSnapshot>]>([
      [
        'a wait asked after the leg was resolved counts nothing past its end',
        { takenAt: at(5), end: { kind: 'RESOLVED', at: at(100) }, awaitingInformation: false, waits: [{ from: at(120), to: at(130) }] },
        { state: SlaClockState.STOPPED, elapsedMinutes: 100, since: at(100), metAt: at(100) },
      ],
      [
        'a wait answered after a redirect pauses the leg until its end, and the clock stops at that end',
        { takenAt: at(5), end: { kind: 'REDIRECTED', at: at(100) }, awaitingInformation: false, waits: [{ from: at(60), to: at(150) }] },
        { state: SlaClockState.STOPPED, elapsedMinutes: 60, since: at(100), metAt: null },
      ],
      [
        'a wait asked after a return is left out, and the clock stops at the return',
        { takenAt: at(5), end: { kind: 'RETURNED', at: at(100) }, awaitingInformation: false, waits: [{ from: at(110), to: null }] },
        { state: SlaClockState.STOPPED, elapsedMinutes: 100, since: at(100), metAt: null },
      ],
    ])('%s', (_, place, expected) => {
      const sla = startedLegSla(at(0), terms(30, 240));
      const kept = keptLegSla(sla, place, at(200), EVERY_MINUTE);
      expect(kept.resolve).toMatchObject(expected);
      expect(keptLegSla(kept, place, at(300), EVERY_MINUTE)).toBe(kept); // keeping twice changes nothing
    });
  });

  describe('the clocks follow the history of the escalation, whenever they are kept (R3 review)', () => {
    it('leaves a waiting span out even when nothing kept the clocks between the request and the answer', () => {
      const escalation = withClocks();
      advance(10);
      expectOk(escalation.take(specialist()));
      advance(50);
      expectOk(escalation.requestInformation('Which account?', specialist()));
      advance(120);
      expectOk(escalation.provideInformation('ACME', helpDesk()));
      advance(30);
      escalation.keepLevelSla(EVERY_MINUTE, helpDesk()); // the first keep since the clocks started
      expect(escalation.levelSla?.take).toMatchObject({ state: SlaClockState.STOPPED, metAt: at(10), elapsedMinutes: 10 });
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, elapsedMinutes: 60, since: at(180), dueAt: at(180 + 180) });
    });

    it('leaves out every waiting span of a leg, answered or still open, kept once at the end', () => {
      const escalation = withClocks();
      expectOk(escalation.take(specialist()));
      advance(20);
      expectOk(escalation.requestInformation('Which account?', specialist()));
      advance(100);
      expectOk(escalation.provideInformation('ACME', helpDesk()));
      advance(30);
      expectOk(escalation.requestInformation('Which browser?', specialist()));
      advance(500);
      escalation.keepLevelSla(EVERY_MINUTE, helpDesk());
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, elapsedMinutes: 50, dueAt: null, breachedAt: null });
    });

    it('starts the clocks of an escalation already waiting for information paused since the question (a late start)', () => {
      const escalation = opened();
      expectOk(escalation.take(specialist()));
      advance(40);
      expectOk(escalation.requestInformation('Which account?', specialist()));
      advance(300);
      expect(escalation.startLevelSla(terms(), helpDesk())).toBe(true);
      expect(escalation.levelSla?.take).toMatchObject({ metAt: at(0), elapsedMinutes: 0 });
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, elapsedMinutes: 40, breachedAt: null });
    });

    it('keeps the waiting span out when a priority change or a calendar change comes before any keep', () => {
      const retargeted = withClocks();
      expectOk(retargeted.take(specialist()));
      advance(20);
      expectOk(retargeted.requestInformation('Which account?', specialist()));
      advance(100);
      retargeted.recalculateLevelSla({ ...terms(30, 960), priority: 'HIGH' }, helpDesk());
      expect(retargeted.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, elapsedMinutes: 20, targetMinutes: 960 });

      const rebased = withClocks();
      expectOk(rebased.take(specialist()));
      advance(20);
      expectOk(rebased.requestInformation('Which account?', specialist()));
      advance(100);
      expectOk(rebased.provideInformation('ACME', helpDesk()));
      advance(10);
      rebased.rescheduleLevelSla(EVERY_MINUTE, new Date(clock.now().getTime() - 5 * 60_000), helpDesk()); // changed after the answer
      expect(rebased.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, elapsedMinutes: 30 });
    });
  });

  it('meets the time to resolve when it is resolved', () => {
    const escalation = withClocks();
    expectOk(escalation.take(specialist()));
    advance(100);
    expectOk(escalation.resolve('Fixed', specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.STOPPED, elapsedMinutes: 100, metAt: at(100) });
  });

  it('stops both clocks, unmet, when it is returned', () => {
    const escalation = withClocks();
    advance(15);
    expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
    escalation.keepLevelSla(EVERY_MINUTE, specialist());
    expect(escalation.levelSla?.take).toMatchObject({ state: SlaClockState.STOPPED, elapsedMinutes: 15, metAt: null });
    expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.STOPPED, elapsedMinutes: 15, metAt: null });
  });

  describe('redirect (ADR-0019, ADR-0058 §6, ADR-0059 §2)', () => {
    it('stops the clocks of the leg it leaves at the redirect, and keeps them on that leg for the reports', () => {
      const escalation = withClocks();
      advance(10);
      expectOk(escalation.take(specialist()));
      advance(20);
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      const [first, second] = escalation.toSnapshot().legs;
      expect(first?.sla?.take).toMatchObject({ state: SlaClockState.STOPPED, metAt: at(10) });
      expect(first?.sla?.resolve).toMatchObject({ state: SlaClockState.STOPPED, elapsedMinutes: 30, metAt: null });
      expect(second?.sla).toBeNull();
      expect(escalation.levelSla).toBeNull();
    });

    it('restarts the clocks at a team of the same level: new clocks from the redirect, with the targets in force now', () => {
      const escalation = withClocks();
      advance(25);
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.startLevelSla(terms(45, 300), specialist())).toBe(true);
      expect(escalation.levelSla?.take).toMatchObject({ targetMinutes: 45, elapsedMinutes: 0, since: at(25), dueAt: at(70) });
      expect(escalation.levelSla?.resolve).toMatchObject({ targetMinutes: 300, dueAt: at(325) });
    });

    it('applies the targets of the new level from the redirect at a team of another level', () => {
      const escalation = withClocks();
      advance(5);
      expectOk(escalation.redirect(DEV, 'Needs a fix', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      escalation.startLevelSla(terms(120, 960), specialist());
      expect(escalation.level).toBe(3);
      expect(escalation.levelSla).toMatchObject({ take: { targetMinutes: 120, dueAt: at(125) }, resolve: { targetMinutes: 960, dueAt: at(965) } });
    });

    it('keeps the instants of every leg, so the total time of the escalation is never lost', () => {
      const escalation = withClocks();
      advance(5);
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      expect(escalation.toSnapshot().legs.map((leg) => leg.startedAt)).toEqual([at(0), at(5)]);
      expect(escalation.toSnapshot().openedAt).toEqual(at(0));
    });
  });

  describe('a priority change of the ticket (ADR-0059 §2 exception)', () => {
    it('retargets the open clocks of the current leg with the targets in force now, keeping the elapsed time', () => {
      const escalation = withClocks();
      advance(20);
      expect(escalation.recalculateLevelSla({ ...terms(120, 960), priority: 'HIGH' }, helpDesk())).toBe(true);
      expect(escalation.levelSla).toMatchObject({ priority: 'HIGH', take: { targetMinutes: 120, elapsedMinutes: 20, dueAt: at(120) }, resolve: { targetMinutes: 960, dueAt: at(960) } });
    });

    it('leaves a met clock alone', () => {
      const escalation = withClocks();
      advance(10);
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      escalation.recalculateLevelSla({ ...terms(5, 960), priority: 'HIGH' }, helpDesk());
      expect(escalation.levelSla?.take).toMatchObject({ targetMinutes: 30, metAt: at(10), breachedAt: null });
      expect(escalation.levelSla?.resolve.targetMinutes).toBe(960);
    });

    it('keeps a paused clock paused under its new target', () => {
      const escalation = withClocks();
      expectOk(escalation.take(specialist()));
      advance(10);
      expectOk(escalation.requestInformation('Which account?', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      escalation.recalculateLevelSla({ ...terms(120, 960), priority: 'HIGH' }, helpDesk());
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.PAUSED, targetMinutes: 960, elapsedMinutes: 10 });
    });

    it('starts a new due stretch of a notice when the new target takes the clock out of it, and only then (one notice per due stretch)', () => {
      const escalation = withClocks(); // URGENT: 30 to take, 240 to resolve
      expect(escalation.levelSla?.rounds).toEqual({ TAKE: { AT_RISK: 0, BREACHED: 0 }, RESOLVE: { AT_RISK: 0, BREACHED: 0 } });
      advance(35); // take: breached (and so at risk); resolve: on time
      escalation.recalculateLevelSla({ ...terms(40, 960), priority: 'HIGH' }, helpDesk()); // take: 5 of 40 left, at risk but no longer breached
      expect(escalation.levelSla?.rounds).toEqual({ TAKE: { AT_RISK: 0, BREACHED: 1 }, RESOLVE: { AT_RISK: 0, BREACHED: 0 } });
      escalation.recalculateLevelSla({ ...terms(120, 960), priority: 'NORMAL' }, helpDesk()); // take: 85 of 120 left, on time again
      expect(escalation.levelSla?.rounds.TAKE).toEqual({ AT_RISK: 1, BREACHED: 1 });
      escalation.recalculateLevelSla({ ...terms(130, 960), priority: 'LOW' }, helpDesk()); // still on time: nothing was due
      expect(escalation.levelSla?.rounds.TAKE).toEqual({ AT_RISK: 1, BREACHED: 1 });
    });

    it('keeps the due stretch across a pause, a resume and a calendar change: they never move a clock out of risk', () => {
      const escalation = withClocks();
      expectOk(escalation.take(specialist()));
      advance(200); // resolve: 40 of 240 left, at risk
      expectOk(escalation.requestInformation('Which account?', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      advance(60);
      expectOk(escalation.provideInformation('ACME', helpDesk()));
      escalation.keepLevelSla(EVERY_MINUTE, helpDesk());
      escalation.rescheduleLevelSla(OFFICE_HOURS, clock.now(), helpDesk());
      expect(escalation.levelSla?.rounds.RESOLVE).toEqual({ AT_RISK: 0, BREACHED: 0 });
    });

    it('changes nothing for the same priority (the targets stay fixed), without clocks or once closed', () => {
      const escalation = withClocks();
      expect(escalation.recalculateLevelSla(terms(1, 1), helpDesk())).toBe(false);
      expect(escalation.levelSla?.take?.targetMinutes).toBe(30);
      expect(opened().recalculateLevelSla({ ...terms(), priority: 'LOW' }, helpDesk())).toBe(false);
      expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.recalculateLevelSla({ ...terms(), priority: 'LOW' }, helpDesk())).toBe(false);
    });
  });

  describe('a calendar change (ADR-0059 §3)', () => {
    it('counts the time still to run of a clock running since before the change with the new calendar, once', () => {
      const escalation = withClocks({ ...terms(), calendar: EVERY_MINUTE });
      advance(60); // 01:00 on a Thursday: 60 minutes counted
      const changedAt = clock.now();
      const calendar = calendarWithHistory(OFFICE_HOURS, [{ calendar: EVERY_MINUTE, until: changedAt }]);
      expect(escalation.rescheduleLevelSla(calendar, changedAt, helpDesk())).toBe(true);
      // 240 - 60 = 180 minutes left, from 09:00 of office hours: 12:00
      expect(escalation.levelSla?.resolve).toMatchObject({ elapsedMinutes: 60, since: changedAt, dueAt: new Date('2026-01-01T12:00:00.000Z') });
      expect(escalation.rescheduleLevelSla(calendar, changedAt, helpDesk())).toBe(false);
    });

    it('leaves alone a clock that is not running', () => {
      const escalation = withClocks();
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expectOk(escalation.requestInformation('Which account?', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      advance(5);
      expect(escalation.rescheduleLevelSla(OFFICE_HOURS, clock.now(), helpDesk())).toBe(false);
    });

    it('reads the time before each change with the calendar in force then', () => {
      const changedAt = at(60);
      const calendar = calendarWithHistory(OFFICE_HOURS, [{ calendar: EVERY_MINUTE, until: changedAt }]);
      expect(calendar.businessMinutesBetween(at(0), at(600))).toBe(60 + 60); // 00:00-01:00 every minute, then 09:00-10:00 of office hours
      expect(lastCalendarChangeOf([{ calendar: EVERY_MINUTE, until: changedAt }])).toEqual(changedAt);
      expect(lastCalendarChangeOf([])).toBeNull();
    });
  });

  // Product decision of 2026-10-16: the queues of escalations put the nearest due instant of a running level clock of the current leg first.
  describe('the due key of the queues', () => {
    it('is the latest instant a date can hold when the escalation has no clocks', () => {
      expect(opened().levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      expect(NO_LEVEL_SLA_DUE.getTime()).toBe(8.64e15);
    });

    it('is the nearest due instant of a running clock of the current leg: the time to take, then the time to resolve once taken', () => {
      const escalation = withClocks();
      expect(escalation.levelSlaDueKey).toEqual(at(30));
      advance(10);
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSlaDueKey).toEqual(at(240));
      expect(levelSlaDueKeyOf(escalation.toSnapshot())).toEqual(at(240));
    });

    it('stays at its due instant once breached, in the past, so a breached escalation comes first', () => {
      const escalation = withClocks();
      advance(45);
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSlaDueKey).toEqual(at(30));
    });

    it('has none while no clock runs: waiting for information once taken, or closed', () => {
      const waiting = withClocks();
      expectOk(waiting.take(specialist()));
      expectOk(waiting.requestInformation('Which account?', specialist()));
      waiting.keepLevelSla(EVERY_MINUTE, specialist());
      expect(waiting.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      const returned = withClocks();
      expectOk(returned.returnToHelpDesk('Not ours', specialist()));
      returned.keepLevelSla(EVERY_MINUTE, specialist());
      expect(returned.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
    });

    it('reads the clocks of the current leg only: none right after a redirect, those of the new leg once started', () => {
      const escalation = withClocks();
      advance(20);
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      escalation.startLevelSla(terms(45, 300), specialist());
      expect(escalation.levelSlaDueKey).toEqual(at(65));
    });

    it('has none while the product SLA is off, kept across a snapshot, and gets it back when the SLA is on again', () => {
      const escalation = withClocks();
      expect(escalation.followLevelSlaSwitch(false)).toBe(true);
      expect(escalation.followLevelSlaSwitch(false)).toBe(false);
      expect(escalation.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      const copy = Escalation.fromSnapshot(escalation.toSnapshot());
      expect(copy.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      expect(copy.followLevelSlaSwitch(true)).toBe(true);
      expect(copy.levelSlaDueKey).toEqual(at(30));
      expect(copy.levelSla?.take?.state).toBe(SlaClockState.RUNNING); // the clocks kept counting
    });

    it('does not follow the switch without clocks or once closed', () => {
      expect(opened().followLevelSlaSwitch(false)).toBe(false);
      const closed = withClocks();
      expectOk(closed.returnToHelpDesk('Not ours', specialist()));
      expect(closed.followLevelSlaSwitch(false)).toBe(false);
      expect(withClocks().followLevelSlaSwitch(true)).toBe(false);
    });
  });

  // ADR-0161 §8: the two instants the «Vencidas» and «En riesgo» filters read, stored with the escalation (the at-risk one needs the product's calendar).
  describe('the breach and at-risk instants of the filters', () => {
    it('has none without clocks, and the breach is the nearest due instant of a running live clock while the at-risk one is when a quarter of the target is left', () => {
      expect(opened().levelSlaBreachAt).toBeNull();
      expect(opened().levelSlaAtRiskAt).toBeNull();
      const escalation = withClocks();
      expect(escalation.levelSlaBreachAt).toEqual(at(30));
      expect(escalation.levelSlaAtRiskAt).toEqual(at(23)); // 30 minutes: a quarter (7.5) left after 22.5, rounded up
    });

    it('moves to the time to resolve once the escalation is taken, in the same keep', () => {
      const escalation = withClocks();
      advance(10);
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSlaBreachAt).toEqual(at(240));
      expect(escalation.levelSlaAtRiskAt).toEqual(at(180));
    });

    it('counts with the calendar it is kept with', () => {
      const escalation = withClocks({ ...terms(), calendar: OFFICE_HOURS });
      advance(0);
      escalation.keepLevelSla(OFFICE_HOURS, helpDesk());
      // Started Thursday 00:00 UTC, outside the office hours: the 30-minute target is counted from 09:00
      expect(escalation.levelSlaAtRiskAt).toEqual(new Date('2026-01-01T09:23:00.000Z'));
      expect(escalation.levelSlaBreachAt).toEqual(new Date('2026-01-01T09:30:00.000Z'));
    });

    it('reads a paused clock that had breached as breached, and one that had not as neither', () => {
      const escalation = withClocks();
      expectOk(escalation.take(specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      advance(300); // the time to resolve (240) breached at 240
      expectOk(escalation.requestInformation('Which account?', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSla?.resolve.state).toBe(SlaClockState.PAUSED);
      expect(escalation.levelSlaBreachAt).toEqual(at(240));
      expect(escalation.levelSlaAtRiskAt).toBeNull(); // only a running clock is at risk
      const notBreached = withClocks();
      expectOk(notBreached.take(specialist()));
      advance(0);
      expectOk(notBreached.requestInformation('Which account?', specialist()));
      notBreached.keepLevelSla(EVERY_MINUTE, specialist());
      expect(notBreached.levelSlaBreachAt).toBeNull();
      expect(notBreached.levelSlaAtRiskAt).toBeNull();
    });

    it('has none once closed, while the product SLA is off, or for a take the team does not measure; the take that is suspended is left out', () => {
      const closed = withClocks();
      expectOk(closed.returnToHelpDesk('Not ours', specialist()));
      closed.keepLevelSla(EVERY_MINUTE, specialist());
      expect([closed.levelSlaBreachAt, closed.levelSlaAtRiskAt]).toEqual([null, null]);
      const off = withClocks();
      expect(off.followLevelSlaSwitch(false)).toBe(true);
      expect([off.levelSlaBreachAt, off.levelSlaAtRiskAt]).toEqual([null, null]);
      expect(off.followLevelSlaSwitch(true)).toBe(true);
      expect(off.levelSlaAtRiskAt).toEqual(at(23)); // kept in the snapshot, written as null by the mapper only while suspended
      const unmeasured = withClocks();
      expect(unmeasured.followTakeSwitch(false)).toBe(true);
      unmeasured.keepLevelSla(EVERY_MINUTE, helpDesk());
      expect(unmeasured.levelSlaBreachAt).toEqual(at(240));
      expect(unmeasured.levelSlaAtRiskAt).toEqual(at(180));
    });

    it('follows a priority change and a calendar change, and survives a snapshot', () => {
      const escalation = withClocks();
      advance(10);
      expect(escalation.recalculateLevelSla(terms(60, 600, 'LOW'), helpDesk())).toBe(true);
      expect(escalation.levelSlaBreachAt).toEqual(at(60));
      expect(escalation.levelSlaAtRiskAt).toEqual(at(45));
      advance(5); // the clock runs since 00:10; the calendar changes at 00:15
      const changedAt = clock.now();
      const calendar = calendarWithHistory(OFFICE_HOURS, [{ calendar: EVERY_MINUTE, until: changedAt }]);
      expect(escalation.rescheduleLevelSla(calendar, changedAt, helpDesk())).toBe(true);
      // The 60-minute take counted 15 minutes by 00:15: 45 are left, which run in office hours from 09:00; the quarter-left mark is 45 - 15 = 30 minutes from 09:00.
      expect(escalation.levelSlaAtRiskAt).toEqual(new Date('2026-01-01T09:30:00.000Z'));
      expect(escalation.levelSlaBreachAt).toEqual(new Date('2026-01-01T09:45:00.000Z'));
      const copy = Escalation.fromSnapshot(escalation.toSnapshot());
      expect([copy.levelSlaBreachAt, copy.levelSlaAtRiskAt]).toEqual([escalation.levelSlaBreachAt, escalation.levelSlaAtRiskAt]);
    });

    it('is the earliest instant over the live clocks, and the same breach rule as the ticket one for a clock that cannot breach any more', () => {
      const started = startedLegSla(at(0), terms());
      expect(levelBreachAtOf(started)).toEqual(at(30));
      expect(levelBreachAtOf({ ...started, takeSuspended: true })).toEqual(at(240));
      expect(levelBreachAtOf({ ...started, take: null })).toEqual(at(240));
      const met = { ...started, take: { ...(started.take as SlaClockSnapshot), state: SlaClockState.STOPPED, dueAt: null, metAt: at(5) }, resolve: { ...started.resolve, state: SlaClockState.STOPPED, dueAt: null, metAt: at(6) } };
      expect(levelBreachAtOf(met)).toBeNull();
    });
  });

  // ADR-0136: a leg may have no take clock (its team does not measure it: `take: null`) or have it suspended: it keeps counting but nothing reads it.
  describe('a leg without a live take clock (ADR-0136)', () => {
    const withoutTake = (): Escalation => withClocks({ ...terms(), measureTake: false });

    it('starts with the time to resolve only when the terms do not measure the take, and stores no take', () => {
      const escalation = withoutTake();
      expect(escalation.levelSla).toMatchObject({ take: null, takeSuspended: false, resolve: { targetMinutes: 240, state: SlaClockState.RUNNING, dueAt: at(240) } });
      expect(escalation.levelSlaDueKey).toEqual(at(240));
    });

    it('keeps no take through a keep, a take of the leg and a late keep, still recording the instant it was taken', () => {
      const escalation = withoutTake();
      advance(10);
      expectOk(escalation.take(specialist()));
      advance(500);
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSla?.take).toBeNull();
      expect(escalation.toSnapshot().legs[0]?.takenAt).toEqual(at(10));
      expect(escalation.levelSla?.resolve).toMatchObject({ state: SlaClockState.RUNNING, dueAt: at(240) });
    });

    it('keeps no take when the priority changes, and retargets the time to resolve only', () => {
      const escalation = withoutTake();
      advance(10);
      expect(escalation.recalculateLevelSla({ ...terms(120, 540, 'HIGH'), measureTake: false }, specialist())).toBe(true);
      expect(escalation.levelSla).toMatchObject({ priority: 'HIGH', take: null, rounds: { TAKE: { AT_RISK: 0, BREACHED: 0 } }, resolve: { targetMinutes: 540, elapsedMinutes: 10 } });
    });

    it('keeps no take when the calendar changes, and rebases the time to resolve', () => {
      const escalation = withoutTake();
      advance(60);
      const changedAt = clock.now();
      const calendar = calendarWithHistory(OFFICE_HOURS, [{ calendar: EVERY_MINUTE, until: changedAt }]);
      expect(escalation.rescheduleLevelSla(calendar, changedAt, helpDesk())).toBe(true);
      expect(escalation.levelSla?.take).toBeNull();
      expect(escalation.levelSla?.resolve).toMatchObject({ elapsedMinutes: 60, since: changedAt });
    });

    it('keeps no take on the leg a redirect leaves, and the next leg starts as its terms say', () => {
      const escalation = withoutTake();
      advance(25);
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      const [first] = escalation.toSnapshot().legs;
      expect(first?.sla).toMatchObject({ take: null, resolve: { state: SlaClockState.STOPPED } });
      expect(escalation.startLevelSla(terms(45, 300), specialist())).toBe(true);
      expect(escalation.levelSla?.take).toMatchObject({ targetMinutes: 45, dueAt: at(70) });
    });

    it('suspends the take of the current leg: it keeps counting, but the due key reads the time to resolve and the take is not live', () => {
      const escalation = withClocks();
      expect(escalation.levelSlaDueKey).toEqual(at(30));
      advance(10);
      expect(escalation.followTakeSwitch(false)).toBe(true);
      expect(escalation.followTakeSwitch(false)).toBe(false);
      expect(escalation.levelSla).toMatchObject({ takeSuspended: true, take: { state: SlaClockState.RUNNING, dueAt: at(30) } });
      expect(escalation.levelSlaDueKey).toEqual(at(240));
      expect(liveTakeOf(escalation.levelSla as LegSlaSnapshot)).toBeNull();
      const copy = Escalation.fromSnapshot(escalation.toSnapshot());
      expect(copy.levelSlaDueKey).toEqual(at(240));
      expect(copy.toSnapshot()).toEqual(escalation.toSnapshot());
    });

    it('resumes a suspended take with the time it counted: its due instant is in force again, even past its target', () => {
      const escalation = withClocks();
      expect(escalation.followTakeSwitch(false)).toBe(true);
      advance(45); // the suspended take would have breached meanwhile
      escalation.keepLevelSla(EVERY_MINUTE, specialist());
      expect(escalation.levelSlaDueKey).toEqual(at(240));
      expect(escalation.followTakeSwitch(true)).toBe(true);
      expect(escalation.followTakeSwitch(true)).toBe(false);
      expect(escalation.levelSla).toMatchObject({ takeSuspended: false, take: { elapsedMinutes: 0, dueAt: at(30) } });
      expect(escalation.levelSlaDueKey).toEqual(at(30));
    });

    it('never suspends a take that was met, a leg without take or without clocks, or a closed escalation', () => {
      const taken = withClocks();
      expectOk(taken.take(specialist()));
      taken.keepLevelSla(EVERY_MINUTE, specialist());
      expect(taken.followTakeSwitch(false)).toBe(false);
      const justTaken = withClocks(); // taken, its clocks not kept yet: the take is still stored as running
      expectOk(justTaken.take(specialist()));
      expect(justTaken.followTakeSwitch(false)).toBe(false);
      expect(withoutTake().followTakeSwitch(false)).toBe(false);
      expect(withoutTake().followTakeSwitch(true)).toBe(false);
      expect(opened().followTakeSwitch(false)).toBe(false);
      const closed = withClocks();
      expectOk(closed.returnToHelpDesk('Not ours', specialist()));
      expect(closed.followTakeSwitch(false)).toBe(false);
    });

    it('does not mix the suspension of the take with the one of the whole product SLA', () => {
      const escalation = withClocks();
      expect(escalation.followTakeSwitch(false)).toBe(true);
      expect(escalation.followLevelSlaSwitch(false)).toBe(true);
      expect(escalation.levelSlaDueKey).toEqual(NO_LEVEL_SLA_DUE);
      expect(escalation.followLevelSlaSwitch(true)).toBe(true);
      expect(escalation.levelSla?.takeSuspended).toBe(true);
      expect(escalation.levelSlaDueKey).toEqual(at(240));
    });

    it('ignores a missing or suspended take in the nearest due instant, and a meaningless take never hides the time to resolve', () => {
      const started = startedLegSla(at(0), terms());
      expect(nearestRunningDueOf(started)).toEqual(at(30));
      expect(nearestRunningDueOf({ ...started, take: null })).toEqual(at(240));
      expect(nearestRunningDueOf({ ...started, takeSuspended: true })).toEqual(at(240));
    });
  });

  it('keeps its clocks across a snapshot', () => {
    const escalation = withClocks();
    const copy = Escalation.fromSnapshot(escalation.toSnapshot());
    expect(copy.levelSla).toEqual(escalation.levelSla);
    expect(copy.toSnapshot()).toEqual(escalation.toSnapshot());
  });
});
