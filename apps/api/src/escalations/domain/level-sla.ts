import { AT_RISK_SHARE, atRiskFrom, calendarAcross, elapsedAt, meetClock, rebaseClock, SlaClockState, startedClock, steerClock } from '../../shared/kernel/sla-clock.js';
import type { ClockCalendar, SlaClockGoal, SlaClockSnapshot } from '../../shared/kernel/sla-clock.js';

/** The fixed priorities of a ticket (ADR-0020): an escalation counts with the priority of its ticket (ADR-0058 §8). */
export type LevelSlaPriority = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW';

/** The two level targets of an escalation (ADR-0019, ADR-0058 §6): the time to take it (`PENDING → IN_PROGRESS`) and the time to resolve it (`→ RESOLVED`). */
export const LevelClock = {
  TAKE: 'TAKE',
  RESOLVE: 'RESOLVE',
} as const;
export type LevelClock = (typeof LevelClock)[keyof typeof LevelClock];
export const LEVEL_CLOCKS: readonly LevelClock[] = Object.freeze(Object.values(LevelClock));

/** The two notices of a level clock (ADR-0058 §5, §6): less than a quarter of the target left, and the target reached. */
export const LevelSlaAlert = {
  AT_RISK: 'AT_RISK',
  BREACHED: 'BREACHED',
} as const;
export type LevelSlaAlert = (typeof LevelSlaAlert)[keyof typeof LevelSlaAlert];
export const LEVEL_SLA_ALERTS: readonly LevelSlaAlert[] = Object.freeze(Object.values(LevelSlaAlert));

/**
 * The due stretch of each notice of each clock (product owner, 2026-10-15): a notice is told once per stretch. A stretch ends only when a new target takes the
 * clock out of the zone of the notice (a priority change, ADR-0059 §2); when it enters it again, the notice is due again. A pause, a resume or a calendar change
 * never takes a clock out of risk: the zone depends on the time counted and the target only.
 */
export type LevelSlaRounds = Readonly<Record<LevelClock, Readonly<Record<LevelSlaAlert, number>>>>;

export const FIRST_ROUNDS: LevelSlaRounds = Object.freeze({ TAKE: Object.freeze({ AT_RISK: 0, BREACHED: 0 }), RESOLVE: Object.freeze({ AT_RISK: 0, BREACHED: 0 }) });

/** The level targets of a product for one level and one priority, in business minutes. */
export interface LevelSlaTargets {
  readonly takeMinutes: number;
  readonly resolveMinutes: number;
}

/** What the clocks of a leg start with: the priority of the ticket, the targets in force now for the level of the leg and that priority, the product's calendar. */
export interface LegSlaTerms {
  /** ADR-0060: the policy the targets come from (the one of the ticket's company when the leg starts); `null` when the caller does not know one. */
  readonly policyId: string | null;
  readonly priority: LevelSlaPriority;
  readonly targets: LevelSlaTargets;
  readonly calendar: ClockCalendar;
  /**
   * ADR-0136 §2: whether the team the leg starts at measures the time to take. `false`: the leg starts with the time to resolve only (`take: null`).
   * Absent reads `true`: only the start of a leg reads it, a retarget or a rebase never adds or removes a clock.
   */
  readonly measureTake?: boolean;
}

/**
 * The level clocks of one leg (ADR-0058 §6): they start when the escalation reaches the level of the leg (its opening, or a redirect) and each keeps the
 * target it started with (ADR-0059 §2), so the clocks of every leg stay on it for the reports by level, stopped once the leg ends.
 */
export interface LegSlaSnapshot {
  /**
   * ADR-0060: the policy the targets were taken from: the one of the ticket's company when the leg started, or when a priority or company change retargeted it.
   * Kept when the policy is deleted later (§8.8). `null` for clocks stored before ADR-0060.
   */
  readonly policyId: string | null;
  /** The priority of the ticket the targets were taken for. */
  readonly priority: LevelSlaPriority;
  /** ADR-0136 §5: `null` when the leg has no take clock (its team does not measure it): it is never created later, so it never comes back. */
  readonly take: SlaClockSnapshot | null;
  /**
   * ADR-0136 §3, §5: the take clock alone is suspended, the way the escalation's `levelSlaSuspended` suspends both: it keeps counting, but no badge, notice or
   * queue order reads it. `false` for a leg stored without it.
   */
  readonly takeSuspended: boolean;
  readonly resolve: SlaClockSnapshot;
  /** The current due stretch of each notice of each clock. */
  readonly rounds: LevelSlaRounds;
}

/** ADR-0059 §3: a change of the product's calendar replaced `calendar`, which was in force until `until`. */
export interface CalendarPeriod {
  readonly calendar: ClockCalendar;
  readonly until: Date;
}

/** The calendar the clocks count with: `current` now, and before each change the one that was in force then (ADR-0059 §3; history oldest first). */
export function calendarWithHistory(current: ClockCalendar, history: readonly CalendarPeriod[]): ClockCalendar {
  return [...history].reverse().reduce<ClockCalendar>((later, period) => calendarAcross(period.calendar, period.until, later), current);
}

/** The instant of the last change of the product's calendar, or `null` when it never changed. */
export function lastCalendarChangeOf(history: readonly CalendarPeriod[]): Date | null {
  return history.at(-1)?.until ?? null;
}

/** The clocks of a leg that reached its level at `from`, with nothing elapsed yet: both, or the time to resolve alone when `terms.measureTake` is `false` (ADR-0136 §2). */
export function startedLegSla(from: Date, terms: LegSlaTerms): LegSlaSnapshot {
  return {
    policyId: terms.policyId,
    priority: terms.priority,
    take: terms.measureTake === false ? null : startedClock(from, terms.targets.takeMinutes, terms.calendar),
    takeSuspended: false,
    resolve: startedClock(from, terms.targets.resolveMinutes, terms.calendar),
    rounds: FIRST_ROUNDS,
  };
}

/** Where a leg is, as its clocks follow it. */
export interface LegPlace {
  /** When the leg was taken, `null` while nobody did. */
  readonly takenAt: Date | null;
  /** The end of the leg: a redirect (`REDIRECTED`), the end of the escalation, or none while it is the current leg of an open escalation. */
  readonly end: { readonly kind: 'REDIRECTED' | 'RETURNED' | 'RESOLVED'; readonly at: Date } | null;
  /** The current leg of an open escalation that waits for information (ADR-0055 §4). */
  readonly awaitingInformation: boolean;
  /**
   * The information requests of the leg, oldest first: each a span the time to resolve does not count, from the question to its answer (`null`: unanswered).
   * Clamped to `end` when the clocks are kept (B7).
   */
  readonly waits: readonly { readonly from: Date; readonly to: Date | null }[];
}

/**
 * The clocks of a leg brought in line with it at `now` (ADR-0058 §6), each with the target it started with:
 * - the time to take is met when the leg is taken; stopped unmet when the leg ends without being taken; running otherwise;
 * - the time to resolve is met when the escalation is resolved; stopped unmet when the leg ends otherwise (a redirect, a return); paused while the escalation
 *   waits for information; running otherwise.
 * A met clock never changes again. The same object when nothing changes. The pauses come from the instants of the information requests, not from when this runs:
 * clocks kept late, started late or rebased before a keep still leave every waiting span out (R3 review), and keeping twice changes nothing.
 */
export function keptLegSla(sla: LegSlaSnapshot, place: LegPlace, now: Date, calendar: ClockCalendar): LegSlaSnapshot {
  const { take: takeClock, resolve: resolveClock } = sla;
  let take = takeClock; // ADR-0136: a leg without a take clock keeps none; a suspended one keeps counting
  if (take !== null && take.metAt === null) {
    if (place.takenAt !== null) take = meetClock(take, place.takenAt, calendar);
    else if (place.end !== null) take = stopAt(take, place.end.at, calendar);
    else take = steerClock(take, 'RUN', take.targetMinutes, now, calendar);
  }
  let resolve = resolveClock;
  if (resolve.metAt === null) {
    for (const wait of waitsWithin(place)) {
      if (wait.from > resolve.since) resolve = steerClock(resolve, 'PAUSE', resolve.targetMinutes, wait.from, calendar);
      if (wait.to !== null && wait.to > resolve.since) resolve = steerClock(resolve, 'RUN', resolve.targetMinutes, wait.to, calendar);
    }
    if (place.end?.kind === 'RESOLVED') resolve = meetClock(resolve, place.end.at, calendar);
    else if (place.end !== null) resolve = stopAt(resolve, place.end.at, calendar);
    else resolve = steerClock(resolve, place.awaitingInformation ? 'PAUSE' : 'RUN', resolve.targetMinutes, now, calendar);
  }
  return take === takeClock && resolve === resolveClock ? sla : { ...sla, take, resolve };
}

/**
 * B7: the waits of a leg clamped to its end. A wait asked at or after the end is left out (the clock stops at the end anyway), and one answered after the end
 * still waits when the leg ends (`to: null`): neither moves the clock past the end of its leg nor counts time beyond it.
 */
function waitsWithin(place: LegPlace): readonly { readonly from: Date; readonly to: Date | null }[] {
  const end = place.end?.at;
  if (end === undefined) return place.waits;
  return place.waits.filter((wait) => wait.from < end).map((wait) => (wait.to !== null && wait.to > end ? { from: wait.from, to: null } : wait));
}

/**
 * ADR-0059 §2 (and ADR-0060 §5: the company of the ticket changed): the clocks of the current leg take `terms` (the targets in force now for the priority and
 * the policy of the ticket's company), counted from
 * their start: the elapsed time does not change, and each stays running, paused or stopped. A met clock keeps its target.
 */
export function retargetedLegSla(sla: LegSlaSnapshot, terms: LegSlaTerms, now: Date): LegSlaSnapshot {
  const retarget = (clock: SlaClockSnapshot, targetMinutes: number): SlaClockSnapshot =>
    clock.metAt !== null ? clock : steerClock(clock, goalOfState(clock.state), targetMinutes, now, terms.calendar);
  const take = sla.take === null ? null : retarget(sla.take, terms.targets.takeMinutes); // ADR-0136: no clock, no target
  const resolve = retarget(sla.resolve, terms.targets.resolveMinutes);
  const roundsOf = (kind: LevelClock, before: SlaClockSnapshot | null, after: SlaClockSnapshot | null) => {
    if (before === null || after === null) return sla.rounds[kind];
    const used = elapsedAt(before, now, terms.calendar);
    const rounds = sla.rounds[kind];
    const next = (alert: LevelSlaAlert): number => (inZone(alert, used, before.targetMinutes) && !inZone(alert, used, after.targetMinutes) ? rounds[alert] + 1 : rounds[alert]);
    return { AT_RISK: next(LevelSlaAlert.AT_RISK), BREACHED: next(LevelSlaAlert.BREACHED) };
  };
  return { policyId: terms.policyId, priority: terms.priority, take, takeSuspended: sla.takeSuspended, resolve, rounds: { TAKE: roundsOf(LevelClock.TAKE, sla.take, take), RESOLVE: roundsOf(LevelClock.RESOLVE, sla.resolve, resolve) } };
}

/** Whether a clock that counted `used` minutes of `targetMinutes` is in the zone of a notice: at risk with a quarter or less left (breached included), breached. */
function inZone(alert: LevelSlaAlert, used: number, targetMinutes: number): boolean {
  const left = targetMinutes - used;
  return alert === LevelSlaAlert.BREACHED ? left <= 0 : left <= targetMinutes * AT_RISK_SHARE;
}

/**
 * ADR-0059 §3: every clock of the leg running since before `changedAt` counts the time still to run with `calendar` from `now` (its elapsed time is kept). The
 * same object when none does: a rebased clock runs since after the change, so a second pass changes nothing.
 */
export function rebasedLegSla(sla: LegSlaSnapshot, calendar: ClockCalendar, changedAt: Date, now: Date): LegSlaSnapshot {
  const rebase = (clock: SlaClockSnapshot): SlaClockSnapshot => (clock.state === SlaClockState.RUNNING && clock.since < changedAt ? rebaseClock(clock, now, calendar) : clock);
  const take = sla.take === null ? null : rebase(sla.take);
  const resolve = rebase(sla.resolve);
  return take === sla.take && resolve === sla.resolve ? sla : { ...sla, take, resolve };
}

/**
 * The due key of an escalation without a running level clock (product decision of 2026-10-16): the latest instant a date can hold, so the queues put it after
 * every escalation with one. The same value as ticketing's own key, so both orders read alike.
 */
export const NO_LEVEL_SLA_DUE = new Date(8.64e15);

/**
 * ADR-0136 §4: the take clock a leg shows, notifies and orders by: not missing and not suspended. `null` otherwise. A suspended clock still exists and keeps
 * counting; it is only left out of what the agent sees. The time to resolve has no such switch: it is always live.
 */
export const liveTakeOf = (sla: LegSlaSnapshot): SlaClockSnapshot | null => (sla.takeSuspended ? null : sla.take);

/** The clocks of the leg a badge, a notice or a queue reads (`liveTakeOf` and the time to resolve), in `LEVEL_CLOCKS` order. */
export const liveLevelClocksOf = (sla: LegSlaSnapshot): SlaClockSnapshot[] => LEVEL_CLOCKS.flatMap((kind) => liveClockOf(sla, kind) ?? []);

/** The nearest due instant of a live running clock of the leg (in the past once it breached), or `null` when none runs (paused, met, stopped, missing, suspended). */
export function nearestRunningDueOf(sla: LegSlaSnapshot): Date | null {
  return liveLevelClocksOf(sla).reduce<Date | null>((nearest, clock) => {
    if (clock.state !== SlaClockState.RUNNING || clock.dueAt === null) return nearest;
    return nearest === null || clock.dueAt < nearest ? clock.dueAt : nearest;
  }, null);
}

const earliest = (instants: readonly Date[]): Date | null => instants.reduce<Date | null>((min, at) => (min === null || at < min ? at : min), null);

/**
 * ADR-0161 §8, the «Vencidas» filter, as the tickets' `slaBreachAtOf` (ADR-0058 §4): the instant the current leg is breached, or will be if nothing changes: the
 * nearest due instant of a live running clock, or the breach of a live paused one (a breached clock stays breached while paused). `null` when no clock runs or
 * waits: a met or stopped clock is never breached now. The escalation is breached at `now` when this is at or before `now`.
 */
export function levelBreachAtOf(sla: LegSlaSnapshot): Date | null {
  const live = liveLevelClocksOf(sla);
  const running = live.flatMap((clock) => (clock.state === SlaClockState.RUNNING && clock.dueAt !== null ? [clock.dueAt] : []));
  const pausedBreaches = live.flatMap((clock) => (clock.state === SlaClockState.PAUSED && clock.breachedAt !== null ? [clock.breachedAt] : []));
  return earliest([...running, ...pausedBreaches]);
}

/**
 * ADR-0161 §8, the «En riesgo» filter: the first instant a live RUNNING clock of the leg has a quarter of its target left or less (`atRiskFrom`, which depends on
 * the product's calendar, so it is stored). `null` when none runs: a clock that waits, was met or stopped is not at risk.
 */
export function levelAtRiskAtOf(sla: LegSlaSnapshot, calendar: ClockCalendar): Date | null {
  return earliest(liveLevelClocksOf(sla).flatMap((clock) => atRiskFrom(clock, calendar) ?? []));
}

/** The clock of `kind` of the leg as it is stored: `null` for a take the leg does not have. */
export const clockOf = (sla: LegSlaSnapshot, kind: LevelClock): SlaClockSnapshot | null => (kind === LevelClock.TAKE ? sla.take : sla.resolve);

/** The clock of `kind` of the leg that is live (ADR-0136 §4): `liveTakeOf` for the take, the time to resolve otherwise. */
export const liveClockOf = (sla: LegSlaSnapshot, kind: LevelClock): SlaClockSnapshot | null => (kind === LevelClock.TAKE ? liveTakeOf(sla) : sla.resolve);

function stopAt(clock: SlaClockSnapshot, at: Date, calendar: ClockCalendar): SlaClockSnapshot {
  return steerClock(clock, 'STOP', clock.targetMinutes, at < clock.since ? clock.since : at, calendar);
}

function goalOfState(state: SlaClockState): SlaClockGoal {
  switch (state) {
    case SlaClockState.RUNNING:
      return 'RUN';
    case SlaClockState.PAUSED:
      return 'PAUSE';
    case SlaClockState.STOPPED:
      return 'STOP';
  }
}

export function copyLegSla(sla: LegSlaSnapshot | null): LegSlaSnapshot | null {
  if (sla === null) return null;
  const date = (value: Date | null): Date | null => (value === null ? null : new Date(value));
  const clock = (c: SlaClockSnapshot): SlaClockSnapshot => ({ ...c, since: new Date(c.since), dueAt: date(c.dueAt), breachedAt: date(c.breachedAt), metAt: date(c.metAt) });
  return { policyId: sla.policyId, priority: sla.priority, take: sla.take === null ? null : clock(sla.take), takeSuspended: sla.takeSuspended, resolve: clock(sla.resolve), rounds: { TAKE: { ...sla.rounds.TAKE }, RESOLVE: { ...sla.rounds.RESOLVE } } };
}
