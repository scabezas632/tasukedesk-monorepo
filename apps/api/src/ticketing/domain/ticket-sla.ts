import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { atRiskFrom, calendarAcross, SlaClockState, SlaStanding, standingOf } from './sla-clock.js';
import type { ClockCalendar, SlaClockGoal, SlaClockSnapshot } from './sla-clock.js';
import type { TicketPriority } from './ticket-vocabulary.js';

/** ADR-0058 §1: the customer's two targets for one priority, in business minutes. */
export interface SlaTargets {
  readonly firstResponseMinutes: number;
  readonly resolutionMinutes: number;
}

/** What the clocks of a ticket need of its product's SLA, as configured now (§8: a running clock uses the targets in force when it is recalculated). */
export interface TicketSlaTerms {
  /**
   * ADR-0060: the policy of the product the targets come from (the one of the ticket's company, or the default), kept on the clocks that take them; `null` when
   * the caller does not know one.
   */
  readonly policyId: string | null;
  /** The product's business calendar (§2). */
  readonly calendar: BusinessCalendar;
  /** Whether a status of category ON_HOLD pauses the customer's clocks (§3; off by default). */
  readonly pauseOnHold: boolean;
  /** ADR-0135 §1: whether the product measures the first response; off, a ticket that enters it gets no first-response clock. */
  readonly measureFirstResponse: boolean;
  readonly targets: Readonly<Record<TicketPriority, SlaTargets>>;
  /**
   * ADR-0059 §3: the calendars the last changes of the product's calendar replaced, oldest first, each with the instant it stopped being in force. Time that
   * elapsed before an instant is business time of the calendar in force then. Absent or empty when the calendar never changed.
   */
  readonly calendarHistory?: readonly { readonly calendar: ClockCalendar; readonly until: Date }[];
}

/** The calendar the clocks count with: the product's now, and before each change the one that was in force (ADR-0059 §3). */
export function clockCalendarOf(terms: TicketSlaTerms): ClockCalendar {
  return [...(terms.calendarHistory ?? [])].reverse().reduce<ClockCalendar>((later, period) => calendarAcross(period.calendar, period.until, later), terms.calendar);
}

/** The instant of the last change of the product's calendar, or `null` when it never changed. */
export function lastCalendarChangeOf(terms: TicketSlaTerms): Date | null {
  return terms.calendarHistory?.at(-1)?.until ?? null;
}

/**
 * The customer's SLA on a ticket (ADR-0058 §1, §3, §8): two clocks, and whether a reply marked «Esperar respuesta del cliente» that reached the customer while
 * the ticket was escalated pauses them until the customer writes or the escalation window closes. `null` on the ticket when it has no clock: its product's
 * SLA was off when it entered it (creation or triage), or it never entered one.
 */
export interface TicketSlaSnapshot {
  /**
   * ADR-0060: the policy the targets of the clocks came from: the one of the ticket's company when they started, or when a priority or company change recomputed
   * them (§4, §5). Kept when the policy is deleted later (§8.8). `null` for clocks started before ADR-0060, or with terms that named no policy.
   */
  readonly policyId: string | null;
  readonly pausedForCustomerReply: boolean;
  /** ADR-0135 §5: `null` when the ticket has no first-response clock (its product does not measure it): it is never created, so it never comes back. */
  readonly firstResponse: SlaClockSnapshot | null;
  readonly resolution: SlaClockSnapshot;
  /**
   * ADR-0058 §5: the notices already handled in the current due stretch of each clock (`SlaNoticeKey`). A notice is sent once per stretch: a pause and a
   * resume do not repeat it; a new stretch does (`rearmedNotices`: the clock was met, or it left the condition, as after a priority change). Empty for a
   * ticket stored before them.
   */
  readonly noticesSent: readonly SlaNoticeKey[];
  /**
   * ADR-0058 §8, product decision of 2026-10-15: the product's SLA is off now. The clocks keep counting, but the ticket shows no badge, gets no notice, sorts
   * as a ticket without a running clock and is never breached for «Vencidos». `false` for a ticket stored before it.
   */
  readonly suspended: boolean;
  /**
   * ADR-0135 §3, §5: the first-response clock alone is suspended, the way `suspended` suspends both: it keeps counting, but the ticket shows it nowhere, gets
   * no notice for it and no list filter or order reads it. `false` for a ticket stored without it.
   */
  readonly firstResponseSuspended: boolean;
  /**
   * ADR-0168: the value of the product's `pauseOnHold` the ticket already follows, what the recompute walk reads. Absent reads as `false`, like a ticket stored
   * before it.
   */
  readonly pauseOnHoldFollowed?: boolean;
}

/** The two customer clocks of a ticket (ADR-0058 §1), as notices and the API name them. */
export const SlaClockName = {
  FIRST_RESPONSE: 'FIRST_RESPONSE',
  RESOLUTION: 'RESOLUTION',
} as const;
export type SlaClockName = (typeof SlaClockName)[keyof typeof SlaClockName];

/** ADR-0058 §5: a clock enters its last quarter (at risk), or reaches its target (breached). */
export const SlaNoticeKind = {
  AT_RISK: 'AT_RISK',
  BREACHED: 'BREACHED',
} as const;
export type SlaNoticeKind = (typeof SlaNoticeKind)[keyof typeof SlaNoticeKind];

export interface SlaNotice {
  readonly clock: SlaClockName;
  readonly kind: SlaNoticeKind;
}

/** How a handled notice is kept on the ticket: `FIRST_RESPONSE.AT_RISK`. */
export type SlaNoticeKey = `${SlaClockName}.${SlaNoticeKind}`;
export const slaNoticeKeyOf = (notice: SlaNotice): SlaNoticeKey => `${notice.clock}.${notice.kind}`;

/** Every notice a ticket can get: two per clock. */
export const SLA_NOTICES: readonly SlaNotice[] = Object.freeze(
  Object.values(SlaClockName).flatMap((clock) => Object.values(SlaNoticeKind).map((kind) => ({ clock, kind }))),
);

/** A clock as the ticket stores it: `null` for a first response the ticket does not have. */
export const slaClockOf = (sla: TicketSlaSnapshot, clock: SlaClockName): SlaClockSnapshot | null => (clock === SlaClockName.FIRST_RESPONSE ? sla.firstResponse : sla.resolution);

/**
 * ADR-0135 §4: a clock the ticket shows, notifies and lists by: not missing, not suspended on its own (the first response) and not under the suspension of the
 * whole SLA. `null` otherwise. A suspended clock still exists and keeps counting; it is only left out of what the agent sees.
 */
export function liveSlaClockOf(sla: TicketSlaSnapshot, clock: SlaClockName): SlaClockSnapshot | null {
  if (sla.suspended || (clock === SlaClockName.FIRST_RESPONSE && sla.firstResponseSuspended)) return null;
  return slaClockOf(sla, clock);
}

const liveSlaClocks = (sla: TicketSlaSnapshot): SlaClockSnapshot[] => Object.values(SlaClockName).flatMap((name) => liveSlaClockOf(sla, name) ?? []);

/**
 * ADR-0058 §5: the instant a notice is due, while the clock it watches RUNS and the ticket did not get it yet: at risk when a quarter of the target is left
 * (`atRiskFrom`), breached at the due instant. `null` otherwise (paused, met or stopped, already handled, or no clocks): nothing to schedule. A breached
 * clock that runs again is due when it breached, so its notice, if it was never handled, is due at once.
 */
export function slaNoticeInstantOf(sla: TicketSlaSnapshot | null, notice: SlaNotice, calendar: ClockCalendar): Date | null {
  if (sla === null || sla.suspended || sla.noticesSent.includes(slaNoticeKeyOf(notice))) return null;
  const clock = liveSlaClockOf(sla, notice.clock);
  if (clock === null || clock.state !== SlaClockState.RUNNING) return null;
  return notice.kind === SlaNoticeKind.AT_RISK ? atRiskFrom(clock, calendar) : clock.dueAt;
}

/**
 * What the clocks do in a status category (golden rule 5: by category, never by the name of a status): SOLVED and CLOSED stop them; WAITING_CUSTOMER always
 * pauses them; ON_HOLD pauses them only when the product says so; and the marked reply pauses them whatever the category, which is an explicit signal of
 * the reply and not of the status (§7).
 */
export function slaGoalOf(category: StatusCategory, pauseOnHold: boolean, pausedForCustomerReply: boolean): SlaClockGoal {
  switch (category) {
    case StatusCategory.SOLVED:
    case StatusCategory.CLOSED:
      return 'STOP';
    case StatusCategory.WAITING_CUSTOMER:
      return 'PAUSE';
    case StatusCategory.ON_HOLD:
      return pauseOnHold || pausedForCustomerReply ? 'PAUSE' : 'RUN';
    case StatusCategory.NEW:
    case StatusCategory.OPEN:
      return pausedForCustomerReply ? 'PAUSE' : 'RUN';
    default: {
      const unknown: never = category;
      throw new Error(`Unknown status category: ${String(unknown)}`);
    }
  }
}

function copyClock(clock: SlaClockSnapshot): SlaClockSnapshot {
  const date = (value: Date | null): Date | null => (value === null ? null : new Date(value));
  return { ...clock, since: new Date(clock.since), dueAt: date(clock.dueAt), breachedAt: date(clock.breachedAt), metAt: date(clock.metAt) };
}

/**
 * ADR-0058 §5 (product decision of 2026-10-15: once per due stretch): the handled notices that still belong to the current stretch of their clock at `at`.
 * A met clock ends its stretch (a reopen starts a new one); a clock back on time re-arms both notices, and one no longer breached re-arms its breach notice
 * (a priority change that bought time). A paused or still-at-risk clock keeps them, so a pause and a resume never repeat a notice.
 */
export function rearmedNotices(sla: TicketSlaSnapshot, at: Date, calendar: ClockCalendar): readonly SlaNoticeKey[] {
  return sla.noticesSent.filter((key) => {
    const [clockName, kind] = key.split('.') as [SlaClockName, SlaNoticeKind];
    const clock = slaClockOf(sla, clockName);
    if (clock === null || clock.metAt !== null) return false; // a clock the ticket does not have owes no notice
    const standing = standingOf(clock, at, calendar);
    if (standing === SlaStanding.STOPPED) return true; // solved without being met: nothing runs, nothing to repeat
    if (standing === SlaStanding.ON_TIME) return false;
    if (kind === SlaNoticeKind.BREACHED) return standing === SlaStanding.BREACHED;
    return true;
  });
}

/**
 * ADR-0058 §4: the latest instant a `Date` holds, the due key of a ticket without a running clock, so that it sorts after every due instant (the tickets
 * without a clock come after the ones with one, in the order of their wait).
 */
export const NO_SLA_DUE = new Date(8.64e15);

const runningDueAts = (sla: TicketSlaSnapshot): Date[] =>
  liveSlaClocks(sla).flatMap((clock) => (clock.state === SlaClockState.RUNNING && clock.dueAt !== null ? [clock.dueAt] : []));

const earliest = (instants: readonly Date[]): Date | null => instants.reduce<Date | null>((min, at) => (min === null || at < min ? at : min), null);

/** ADR-0058 §4: the nearest due instant of a running clock of the ticket (in the past once it breached), or `NO_SLA_DUE`. What the `triage` order reads. */
export function slaDueKeyOf(sla: TicketSlaSnapshot | null): Date {
  return (sla === null || sla.suspended ? null : earliest(runningDueAts(sla))) ?? NO_SLA_DUE;
}

/**
 * ADR-0058 §4, the «Vencidos» filter: the instant the ticket is breached, or will be if nothing changes: the nearest due instant of a running clock, or the
 * breach of a paused one (a breached clock stays breached while paused). `null` when no clock runs or waits: a met or stopped clock is never breached now.
 * A ticket is breached at `now` when this is at or before `now`.
 */
export function slaBreachAtOf(sla: TicketSlaSnapshot | null): Date | null {
  if (sla === null || sla.suspended) return null;
  const pausedBreaches = liveSlaClocks(sla).flatMap((clock) => (clock.state === SlaClockState.PAUSED && clock.breachedAt !== null ? [clock.breachedAt] : []));
  return earliest([...runningDueAts(sla), ...pausedBreaches]);
}

export function copyTicketSla(sla: TicketSlaSnapshot | null): TicketSlaSnapshot | null {
  return sla === null
    ? null
    : { policyId: sla.policyId, pausedForCustomerReply: sla.pausedForCustomerReply, firstResponse: sla.firstResponse === null ? null : copyClock(sla.firstResponse), resolution: copyClock(sla.resolution), noticesSent: [...sla.noticesSent], suspended: sla.suspended, firstResponseSuspended: sla.firstResponseSuspended, ...(sla.pauseOnHoldFollowed === undefined ? {} : { pauseOnHoldFollowed: sla.pauseOnHoldFollowed }) };
}

/** One step of a ticket's history that says where it was (ADR-0067), as the refund of the on-hold time reads it (ADR-0168). */
export type SlaStatusStep =
  | { readonly type: 'OPENED' | 'TRIAGED' | 'DISCARDED' | 'RESTORED' | 'IMPORTED'; readonly at: Date }
  | { readonly type: 'MOVED'; readonly at: Date; readonly from: StatusCategory; readonly to: StatusCategory };

/** The steps of a ticket, oldest first; `null` when there are too many to read. */
export type SlaStatusHistory = readonly SlaStatusStep[] | null;

/** What the ticket says of itself now, which its history must agree with. */
export interface SlaHistorySubject {
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly statusCategory: StatusCategory;
}

/**
 * ADR-0168: the business minutes the ticket spent in the NEW and OPEN categories from its creation (where its clocks start) to `at`, the time in triage included
 * and the time discarded left out. `LAGGING` when the history has not caught up with the last change of place; `INCOMPLETE` when it cannot be trusted: it does
 * not reach the creation, has a gap, is of an imported ticket or is too long.
 */
export function newAndOpenMinutes(history: SlaStatusHistory, ticket: SlaHistorySubject, at: Date, calendar: ClockCalendar): number | 'LAGGING' | 'INCOMPLETE' {
  if (history === null || history.some((step) => step.type === 'IMPORTED')) return 'INCOMPLETE';
  const last = history.at(-1);
  if (last === undefined || last.at < ticket.statusChangedAt) return 'LAGGING';
  if (history[0]?.type !== 'OPENED') return 'INCOMPLETE';
  let category: StatusCategory = StatusCategory.NEW; // every ticket opened here starts in it
  let discarded = false;
  let from = ticket.createdAt;
  let minutes = 0;
  const countUntil = (until: Date): void => {
    if (!discarded && (category === StatusCategory.NEW || category === StatusCategory.OPEN)) minutes += calendar.businessMinutesBetween(from, until);
    from = until;
  };
  for (const step of history.slice(1)) {
    if (step.type === 'MOVED') {
      if (discarded || step.from !== category) return 'INCOMPLETE';
      countUntil(step.at);
      category = step.to;
    } else if (step.type === 'DISCARDED' || step.type === 'RESTORED') {
      if (discarded !== (step.type === 'RESTORED')) return 'INCOMPLETE';
      countUntil(step.at);
      discarded = step.type === 'DISCARDED';
    }
  }
  if (discarded || category !== ticket.statusCategory) return 'INCOMPLETE';
  countUntil(at);
  return minutes;
}
