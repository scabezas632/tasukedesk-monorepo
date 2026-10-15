import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';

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

/** ADR-0058 §4: a target is at risk when less than a quarter of it is left. */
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
export function startedClock(from: Date, targetMinutes: number, calendar: BusinessCalendar): SlaClockSnapshot {
  return { targetMinutes, elapsedMinutes: 0, state: SlaClockState.RUNNING, since: new Date(from), dueAt: dueFrom(from, 0, targetMinutes, calendar), breachedAt: null, metAt: null };
}

/** Business minutes the clock has counted by `at`: what it had, plus the running stretch since it last started (none before it). */
export function elapsedAt(clock: SlaClockSnapshot, at: Date, calendar: BusinessCalendar): number {
  return clock.state === SlaClockState.RUNNING ? clock.elapsedMinutes + calendar.businessMinutesBetween(clock.since, at) : clock.elapsedMinutes;
}

/**
 * The clock at `at`, counting, paused or stopped as told, against `targetMinutes` (the target in force now, §8: a priority change or a new configuration
 * recalculates from the start of the clock, and the time already elapsed does not change). The time it ran until `at` is kept in business minutes of the
 * calendar in force now, so a later change of the calendar only applies to time that has not elapsed yet (§8). The same object when nothing changes.
 * A clock that is told to stop is not met by it: meeting is `meetClock`.
 */
export function steerClock(clock: SlaClockSnapshot, goal: SlaClockGoal, targetMinutes: number, at: Date, calendar: BusinessCalendar): SlaClockSnapshot {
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
 * The target (the one in force now, by default the clock's) is met at `metAt`: the clock counts up to then and stops. A `metAt` before the clock last started
 * counts nothing more (the effects of a delivery run after it, and the clock may have restarted in between).
 */
export function meetClock(clock: SlaClockSnapshot, metAt: Date, calendar: BusinessCalendar, targetMinutes: number = clock.targetMinutes): SlaClockSnapshot {
  const end = clock.state === SlaClockState.RUNNING && metAt < clock.since ? clock.since : metAt;
  const used = elapsedAt(clock, end, calendar);
  const breachedAt = used >= targetMinutes ? (clock.breachedAt ?? breachInstant(clock, end)) : null;
  return { targetMinutes, elapsedMinutes: used, state: SlaClockState.STOPPED, since: new Date(end), dueAt: null, breachedAt, metAt: new Date(metAt) };
}

/** How the clock stands at `at` (§4): met, stopped, breached (paused or not), paused, at risk (less than 25 % left) or on time. */
export function standingOf(clock: SlaClockSnapshot, at: Date, calendar: BusinessCalendar): SlaStanding {
  if (clock.metAt !== null) return SlaStanding.MET;
  if (clock.state === SlaClockState.STOPPED) return SlaStanding.STOPPED;
  const left = clock.targetMinutes - elapsedAt(clock, at, calendar);
  if (left <= 0) return SlaStanding.BREACHED;
  if (clock.state === SlaClockState.PAUSED) return SlaStanding.PAUSED;
  return left < clock.targetMinutes * AT_RISK_SHARE ? SlaStanding.AT_RISK : SlaStanding.ON_TIME;
}

/**
 * The instant a RUNNING clock has a quarter of its target left (from then on it is at risk; rounded up to the whole business minute), or the instant it last
 * started when it already had less; `null` for a clock that does not run. What the at-risk notice is scheduled for (S4).
 */
export function atRiskFrom(clock: SlaClockSnapshot, calendar: BusinessCalendar): Date | null {
  if (clock.state !== SlaClockState.RUNNING) return null;
  const threshold = clock.targetMinutes * (1 - AT_RISK_SHARE);
  if (clock.elapsedMinutes >= threshold) return new Date(clock.since);
  return calendar.addBusinessMinutes(clock.since, Math.ceil(threshold - clock.elapsedMinutes));
}

/** When a clock that counted `used` minutes by `from` reaches its target, rounded up to the whole business minute (targets are whole minutes). */
function dueFrom(from: Date, used: number, targetMinutes: number, calendar: BusinessCalendar): Date {
  return calendar.addBusinessMinutes(from, Math.max(0, Math.ceil(targetMinutes - used)));
}

/** The instant a clock that now exceeds its target reached it: its due instant when it ran past it, else `at` (a lower target, or a stopped clock). */
function breachInstant(clock: SlaClockSnapshot, at: Date): Date {
  return clock.state === SlaClockState.RUNNING && clock.dueAt !== null && clock.dueAt <= at ? new Date(clock.dueAt) : new Date(at);
}
