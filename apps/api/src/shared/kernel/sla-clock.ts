import type { BusinessCalendar } from './business-calendar.js';

/**
 * One customer target of a ticket (ADR-0058 §1, §8): the first response or the resolution, counted in business minutes of the product's calendar (§2).
 *
 * - `RUNNING`: it counts; `dueAt` is the instant it reaches its target (in the past once it breached).
 * - `PAUSED`: it does not count (WAITING_CUSTOMER, ON_HOLD when the product says so, a reply marked «Esperar respuesta del cliente»: §3).
 * - `STOPPED`: it was met (`metAt`), or the ticket is SOLVED or CLOSED. A stopped clock runs again when the ticket is reopened, unless it was the first
 *   response and it was met: that one is final.
 */
export const SlaClockState = {
  RUNNING: 'RUNNING',
  PAUSED: 'PAUSED',
  STOPPED: 'STOPPED',
} as const;
export type SlaClockState = (typeof SlaClockState)[keyof typeof SlaClockState];
export const SLA_CLOCK_STATES: readonly SlaClockState[] = Object.freeze(Object.values(SlaClockState));

/** What a clock asks of a calendar: business time between two instants and the instant some business minutes after another. */
export type ClockCalendar = Pick<BusinessCalendar, 'businessMinutesBetween' | 'addBusinessMinutes'>;

/**
 * ADR-0059 §3: the calendar of a product whose calendar changed at `changedAt`: the time before the change is business time of `previous` (it never gets
 * recomputed: a holiday added for a past date gives nothing back), the time after it is business time of `current`.
 */
export function calendarAcross(previous: ClockCalendar, changedAt: Date, current: ClockCalendar): ClockCalendar {
  return {
    businessMinutesBetween(from: Date, to: Date): number {
      if (to <= changedAt) return previous.businessMinutesBetween(from, to);
      if (from >= changedAt) return current.businessMinutesBetween(from, to);
      return previous.businessMinutesBetween(from, changedAt) + current.businessMinutesBetween(changedAt, to);
    },
    addBusinessMinutes(from: Date, minutes: number): Date {
      if (from >= changedAt) return current.addBusinessMinutes(from, minutes);
      const before = previous.businessMinutesBetween(from, changedAt);
      if (minutes <= before) return previous.addBusinessMinutes(from, minutes);
      return current.addBusinessMinutes(changedAt, Math.ceil(minutes - before));
    },
  };
}

/** What the ticket asks of a clock: to count, to stop counting for a while, or to stop. */
export type SlaClockGoal = 'RUN' | 'PAUSE' | 'STOP';

const STATE_OF_GOAL: Readonly<Record<SlaClockGoal, SlaClockState>> = { RUN: SlaClockState.RUNNING, PAUSE: SlaClockState.PAUSED, STOP: SlaClockState.STOPPED };

export interface SlaClockSnapshot {
  /** Business minutes of the target, as the product set it for the ticket's priority the last time the clock was recomputed (§8). */
  readonly targetMinutes: number;
  /** Business minutes counted before `since` while RUNNING, all of them otherwise. Exact: fractional when the instants are not whole minutes apart. */
  readonly elapsedMinutes: number;
  readonly state: SlaClockState;
  /** When it entered its state: the instant it last (re)started counting while RUNNING. */
  readonly since: Date;
  /** RUNNING only (null otherwise): when it reaches its target, rounded up to the whole business minute. What the inbox sorts and filters by (S5). */
  readonly dueAt: Date | null;
  /**
   * When it reached its target, once it did; kept across pauses so that a breached clock that runs again is still due when it breached. When a lower
   * target is already exceeded the instant is not reconstructed: it is the instant the target changed. `null` while the target is not exceeded.
   */
  readonly breachedAt: Date | null;
  /** When it was met: the delivery of the first public reply (golden rule 4) or the entry into SOLVED; `null` otherwise, and again when reopened. */
  readonly metAt: Date | null;
}

/** ADR-0058 §4: a target is at risk when a quarter of it or less is left (`standingOf` and `atRiskFrom` share the boundary). */
export const AT_RISK_SHARE = 0.25;

/** How a clock stands at an instant, for the badge and the notices (§4, §5). A breached clock stays breached while paused: the delay is already there. */
export const SlaStanding = {
  ON_TIME: 'ON_TIME',
  AT_RISK: 'AT_RISK',
  BREACHED: 'BREACHED',
  PAUSED: 'PAUSED',
  MET: 'MET',
  STOPPED: 'STOPPED',
} as const;
export type SlaStanding = (typeof SlaStanding)[keyof typeof SlaStanding];

/** A clock that counts from `from` (the creation of the ticket, §8), with nothing elapsed yet. */
export function startedClock(from: Date, targetMinutes: number, calendar: ClockCalendar): SlaClockSnapshot {
  return { targetMinutes, elapsedMinutes: 0, state: SlaClockState.RUNNING, since: new Date(from), dueAt: dueFrom(from, 0, targetMinutes, calendar), breachedAt: null, metAt: null };
}

/** Business minutes the clock has counted by `at`: what it had, plus the running stretch since it last started (none before it). */
export function elapsedAt(clock: SlaClockSnapshot, at: Date, calendar: ClockCalendar): number {
  return clock.state === SlaClockState.RUNNING ? clock.elapsedMinutes + calendar.businessMinutesBetween(clock.since, at) : clock.elapsedMinutes;
}

/**
 * The clock at `at`, counting, paused or stopped as told, against `targetMinutes` (the target in force now, §8: a priority change or a new configuration
 * recalculates from the start of the clock, and the time already elapsed does not change). The time it ran until `at` is kept in business minutes of the
 * calendar in force now, so a later change of the calendar only applies to time that has not elapsed yet (§8). The same object when nothing changes.
 * A clock that is told to stop is not met by it: meeting is `meetClock`.
 */
export function steerClock(clock: SlaClockSnapshot, goal: SlaClockGoal, targetMinutes: number, at: Date, calendar: ClockCalendar): SlaClockSnapshot {
  const state = STATE_OF_GOAL[goal];
  if (clock.state === state && clock.targetMinutes === targetMinutes) return clock;
  const used = elapsedAt(clock, at, calendar);
  const breachedAt = used >= targetMinutes ? (clock.breachedAt ?? breachInstant(clock, at)) : null;
  if (state === SlaClockState.RUNNING) {
    return { targetMinutes, elapsedMinutes: used, state, since: new Date(at), dueAt: breachedAt ?? dueFrom(at, used, targetMinutes, calendar), breachedAt, metAt: null };
  }
  return { targetMinutes, elapsedMinutes: used, state, since: clock.state === state ? clock.since : new Date(at), dueAt: null, breachedAt, metAt: null };
}

/**
 * ADR-0059 §3: a RUNNING clock after a change of the calendar: the minutes it counted until `at` are kept, and its due instant is computed again from `at`
 * with `calendar` (the time still to run takes the calendar in force). A breached clock stays breached. A clock that is not running has no due instant: the
 * same object (it takes the calendar in force when it runs again).
 */
export function rebaseClock(clock: SlaClockSnapshot, at: Date, calendar: ClockCalendar): SlaClockSnapshot {
  if (clock.state !== SlaClockState.RUNNING) return clock;
  const used = elapsedAt(clock, at, calendar);
  const breachedAt = used >= clock.targetMinutes ? (clock.breachedAt ?? breachInstant(clock, at)) : null;
  return { ...clock, elapsedMinutes: used, since: new Date(at), dueAt: breachedAt ?? dueFrom(at, used, clock.targetMinutes, calendar), breachedAt };
}

/**
 * ADR-0168: a RUNNING or PAUSED clock keeps at most `cap` of the minutes it counted by `at`. It never adds time. A clock that is no longer past its target loses
 * its breach, and a RUNNING one computes its due instant again from `at`. The same object when it counted no more than `cap`, or is stopped or met.
 */
export function capClock(clock: SlaClockSnapshot, cap: number, at: Date, calendar: ClockCalendar): SlaClockSnapshot {
  if (clock.metAt !== null || clock.state === SlaClockState.STOPPED) return clock;
  if (elapsedAt(clock, at, calendar) - cap <= MINUTE_TOLERANCE) return clock; // sums over several stretches are not exact
  const breachedAt = cap >= clock.targetMinutes ? (clock.breachedAt ?? breachInstant(clock, at)) : null;
  if (clock.state === SlaClockState.PAUSED) return { ...clock, elapsedMinutes: cap, breachedAt };
  return { ...clock, elapsedMinutes: cap, since: new Date(at), dueAt: breachedAt ?? dueFrom(at, cap, clock.targetMinutes, calendar), breachedAt };
}

/** A thousandth of a minute: below it, two sums of business time are the same. */
const MINUTE_TOLERANCE = 0.001;

/**
 * The target (the one in force now, by default the clock's) is met at `metAt`: the clock counts up to then, never past it, and stops. The effects of a delivery
 * run after it, so the clock may have changed in between (its `since` is later than `metAt`):
 * - it RUNS again since then: it was paused across the delivery, so it counted nothing after it and keeps what it had;
 * - it is PAUSED or STOPPED since then: it ran from the delivery until that change, so that stretch is taken back out (a breach that only happened after the
 *   delivery never happened).
 * One change between a delivery and its effects is assumed: they run within seconds of each other.
 */
export function meetClock(clock: SlaClockSnapshot, metAt: Date, calendar: ClockCalendar, targetMinutes: number = clock.targetMinutes): SlaClockSnapshot {
  const late = metAt < clock.since;
  let used: number;
  let end: Date;
  if (clock.state === SlaClockState.RUNNING) {
    end = late ? clock.since : metAt;
    used = elapsedAt(clock, end, calendar);
  } else {
    end = metAt;
    used = late ? Math.max(0, clock.elapsedMinutes - calendar.businessMinutesBetween(metAt, clock.since)) : clock.elapsedMinutes;
  }
  const breachedAt = used >= targetMinutes ? (clock.breachedAt !== null && clock.breachedAt <= end ? clock.breachedAt : breachInstant(clock, end)) : null;
  return { targetMinutes, elapsedMinutes: used, state: SlaClockState.STOPPED, since: new Date(end), dueAt: null, breachedAt, metAt: new Date(metAt) };
}

/**
 * ADR-0060 §8.9: a STOPPED clock takes `targetMinutes` without running again: what it counted and whether it was met stay; it is breached when what it counted
 * reaches the new target (at `at`, the instant the target changed, when it was not breached before: the instant is not reconstructed), and no longer breached
 * when it does not. A clock that is not stopped is the same object: it is retargeted by `steerClock`.
 */
export function retargetStoppedClock(clock: SlaClockSnapshot, targetMinutes: number, at: Date): SlaClockSnapshot {
  if (clock.state !== SlaClockState.STOPPED || clock.targetMinutes === targetMinutes) return clock;
  const breachedAt = clock.elapsedMinutes >= targetMinutes ? (clock.breachedAt ?? new Date(at)) : null;
  return { ...clock, targetMinutes, breachedAt };
}

/** How the clock stands at `at` (§4): met, stopped, breached (paused or not), paused, at risk (25 % or less left) or on time. */
export function standingOf(clock: SlaClockSnapshot, at: Date, calendar: ClockCalendar): SlaStanding {
  if (clock.metAt !== null) return SlaStanding.MET;
  if (clock.state === SlaClockState.STOPPED) return SlaStanding.STOPPED;
  const left = clock.targetMinutes - elapsedAt(clock, at, calendar);
  if (left <= 0) return SlaStanding.BREACHED;
  if (clock.state === SlaClockState.PAUSED) return SlaStanding.PAUSED;
  return left <= clock.targetMinutes * AT_RISK_SHARE ? SlaStanding.AT_RISK : SlaStanding.ON_TIME; // a quarter left is at risk: the instant `atRiskFrom` names
}

/**
 * The instant a RUNNING clock has a quarter of its target left (from then on it is at risk; rounded up to the whole business minute), or the instant it last
 * started when it already had less; `null` for a clock that does not run. What the at-risk notice is scheduled for (S4).
 */
export function atRiskFrom(clock: SlaClockSnapshot, calendar: ClockCalendar): Date | null {
  if (clock.state !== SlaClockState.RUNNING) return null;
  const threshold = clock.targetMinutes * (1 - AT_RISK_SHARE);
  if (clock.elapsedMinutes >= threshold) return new Date(clock.since);
  return calendar.addBusinessMinutes(clock.since, Math.ceil(threshold - clock.elapsedMinutes));
}

/** When a clock that counted `used` minutes by `from` reaches its target, rounded up to the whole business minute (targets are whole minutes). */
function dueFrom(from: Date, used: number, targetMinutes: number, calendar: ClockCalendar): Date {
  return calendar.addBusinessMinutes(from, Math.max(0, Math.ceil(targetMinutes - used)));
}

/** The instant a clock that now exceeds its target reached it: its due instant when it ran past it, else `at` (a lower target, or a stopped clock). */
function breachInstant(clock: SlaClockSnapshot, at: Date): Date {
  return clock.state === SlaClockState.RUNNING && clock.dueAt !== null && clock.dueAt <= at ? new Date(clock.dueAt) : new Date(at);
}
