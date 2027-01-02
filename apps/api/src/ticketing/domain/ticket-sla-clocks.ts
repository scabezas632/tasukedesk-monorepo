import { capClock, meetClock, rebaseClock, retargetStoppedClock, SlaStanding, standingOf, startedClock, steerClock } from './sla-clock.js';
import type { ClockCalendar, SlaClockGoal, SlaClockSnapshot, SlaClockState } from './sla-clock.js';
import { clockCalendarOf, lastCalendarChangeOf, liveSlaClockOf, newAndOpenMinutes, rearmedNotices, slaGoalOf, SlaNoticeKind, slaNoticeInstantOf, slaNoticeKeyOf } from './ticket-sla.js';
import type { SlaNotice, SlaStatusHistory, TicketSlaSnapshot, TicketSlaTerms } from './ticket-sla.js';
import { TicketStateType } from './ticket-vocabulary.js';
import type { ImportSystem, TicketPriority, TicketState } from './ticket-vocabulary.js';

/*
 * How the customer's SLA clocks of a ticket change (ADR-0058). Every function is pure: it takes the clocks and answers the ones that follow, the SAME object
 * when nothing changes, which is how `Ticket` knows. `Ticket` is the only caller: it owns the clocks, saves them in its own unit of work and records the events.
 */

/** What the clocks read of their ticket; they never change it. */
export interface SlaFacts {
  readonly state: TicketState;
  readonly priority: TicketPriority;
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly firstResponseAt: Date | null;
  readonly importedFrom?: ImportSystem | undefined;
}

/** What `followHoldPause` did (ADR-0168): nothing, a change (with the on-hold time given back when it applies, or without it), or a wait for the history. */
export type HoldPauseOutcome = 'UNCHANGED' | 'CHANGED' | 'CHANGED_NO_REFUND' | 'HISTORY_LAGGING';

/** How long after its last change of place a ticket's history may still be on its way (the outbox projects it): past it, the history is taken as incomplete. */
const HISTORY_LAG_GRACE_MS = 5 * 60_000;

/** What became of a notice: the clocks that remember it when it was due, with the target in force then when it has to be told. */
export type NotedSlaNotice =
  | { readonly outcome: 'NONE' }
  | { readonly outcome: 'NOT_DUE'; readonly dueAt: Date }
  | { readonly outcome: 'SUPPRESSED'; readonly sla: TicketSlaSnapshot }
  | { readonly outcome: 'SENT'; readonly sla: TicketSlaSnapshot; readonly targetMinutes: number };

/** The goal that keeps a clock where it is: a retarget changes its target, never whether it runs. */
const goalOfState = (state: SlaClockState): SlaClockGoal => (state === 'RUNNING' ? 'RUN' : state === 'PAUSED' ? 'PAUSE' : 'STOP');

/**
 * The clocks of a ticket that enters a product: both start (only the resolution one when the product does not measure the first response, ADR-0135 §2),
 * counting from the creation of the ticket (ADR-0018: the time in triage counts) with the targets of its priority, and are brought in line with where it is now.
 */
export function startTicketSla(facts: SlaFacts, terms: TicketSlaTerms, now: Date): TicketSlaSnapshot {
  const targets = terms.targets[facts.priority];
  const calendar = clockCalendarOf(terms);
  const started: TicketSlaSnapshot = {
    policyId: terms.policyId,
    pausedForCustomerReply: false,
    firstResponse: terms.measureFirstResponse ? startedClock(facts.createdAt, targets.firstResponseMinutes, calendar) : null, // ADR-0135 §2: a product that does not measure it gives the ticket none, ever
    resolution: startedClock(facts.createdAt, targets.resolutionMinutes, calendar),
    noticesSent: [],
    suspended: false,
    firstResponseSuspended: false,
    ...(terms.pauseOnHold ? { pauseOnHoldFollowed: true } : {}), // ADR-0168: absent reads as false
  };
  return keepTicketSla(started, facts, terms, now);
}

/**
 * Brings the clocks in line with the ticket at `now` (ADR-0058 §3, §8; ADR-0059): the first response is met by the delivery of the first public reply
 * (`firstResponseAt`, golden rule 4) and is final; otherwise both clocks run, pause or stop as the category of the status and the marked reply say
 * (`slaGoalOf`), a discarded ticket pauses them (ADR-0059 §4), and a stopped resolution is met at the instant it stopped. Each clock keeps the target it
 * started with (ADR-0059 §2): a change of the product's targets never reaches it; only `retargetTicketSla` does.
 */
export function keepTicketSla(current: TicketSlaSnapshot, facts: SlaFacts, terms: TicketSlaTerms, now: Date): TicketSlaSnapshot {
  const place = facts.state;
  if (place.type === TicketStateType.PENDING_TRIAGE) return current; // never had a product: no clock
  // ADR-0168: a ticket the walk passed by (solved, discarded) while the pause was turned off stops saying it follows it, so turning it on reaches it. The
  // other way is only for the walk, which gives the time on hold back.
  const sla = !terms.pauseOnHold && current.pauseOnHoldFollowed === true ? { ...current, pauseOnHoldFollowed: false } : current;
  const goal = place.type === TicketStateType.DISCARDED ? 'PAUSE' : slaGoalOf(place.statusCategory, terms.pauseOnHold, sla.pausedForCustomerReply);
  const calendar = clockCalendarOf(terms);

  let firstResponse = sla.firstResponse; // ADR-0135: no clock stays none (`firstResponseAt` is recorded by the reply, not by the clock); a suspended one keeps counting
  if (firstResponse !== null && firstResponse.metAt === null) {
    const answeredAt = facts.firstResponseAt;
    firstResponse = answeredAt === null ? steerClock(firstResponse, goal, firstResponse.targetMinutes, now, calendar) : meetClock(firstResponse, answeredAt, calendar);
  }
  const resolution =
    goal !== 'STOP'
      ? steerClock(sla.resolution, goal, sla.resolution.targetMinutes, now, calendar)
      : sla.resolution.metAt === null
        ? meetClock(sla.resolution, now, calendar)
        : sla.resolution; // SOLVED already, now CLOSED: met when it was solved
  const kept = { ...sla, firstResponse, resolution };
  const noticesSent = rearmedNotices(kept, now, calendar);
  return firstResponse !== sla.firstResponse || resolution !== sla.resolution || noticesSent.length !== sla.noticesSent.length ? { ...kept, noticesSent } : sla;
}

/** ADR-0058 §8 (product decision of 2026-10-15): suspended clocks keep counting, but are neither shown, notified, sorted nor breached. */
export function suspendTicketSla(sla: TicketSlaSnapshot, suspended: boolean): TicketSlaSnapshot {
  return sla.suspended === suspended ? sla : { ...sla, suspended };
}

/** ADR-0135 §3: the first-response clock alone, like the suspension of both and independent of it. Nothing for a ticket that never had that clock. */
export function suspendFirstResponse(sla: TicketSlaSnapshot, suspended: boolean): TicketSlaSnapshot {
  return sla.firstResponse === null || sla.firstResponseSuspended === suspended ? sla : { ...sla, firstResponseSuspended: suspended };
}

/** ADR-0058 §3: whether a marked reply pauses the clocks. They follow on the next `keepTicketSla`. */
export function pauseForCustomerReply(sla: TicketSlaSnapshot, paused: boolean): TicketSlaSnapshot {
  return sla.pausedForCustomerReply === paused ? sla : { ...sla, pausedForCustomerReply: paused };
}

/**
 * ADR-0168: the product's `pauseOnHold` changed and this OPEN ticket does not follow it yet. The clocks are kept as usual, so an ON_HOLD ticket pauses or runs
 * again at once. Turned on, each clock not met and not stopped also keeps at most the business time the ticket spent in NEW and OPEN (`history`): the time on
 * hold is given back once, nothing is ever added, and a history that cannot be trusted gives nothing back (`CHANGED_NO_REFUND`). Turned off, nothing is taken
 * back. `HISTORY_LAGGING` changes nothing: try again. A solved, closed or discarded ticket is never touched.
 */
export function followHoldPause(
  current: TicketSlaSnapshot,
  facts: SlaFacts,
  terms: TicketSlaTerms,
  history: SlaStatusHistory,
  now: Date,
): { readonly sla: TicketSlaSnapshot; readonly outcome: HoldPauseOutcome } {
  const place = facts.state;
  if (place.type !== TicketStateType.PRODUCT || slaGoalOf(place.statusCategory, false, false) === 'STOP') return { sla: current, outcome: 'UNCHANGED' };
  const followed = current.pauseOnHoldFollowed === true;
  const calendar = clockCalendarOf(terms);
  let spent: number | null = null;
  let refundMissed = false;
  if (terms.pauseOnHold && !followed) {
    const subject = { createdAt: facts.createdAt, statusChangedAt: facts.statusChangedAt, statusCategory: place.statusCategory };
    const read = facts.importedFrom === undefined ? newAndOpenMinutes(history, subject, now, calendar) : 'INCOMPLETE';
    if (read === 'LAGGING' && now.getTime() - facts.statusChangedAt.getTime() < HISTORY_LAG_GRACE_MS) return { sla: current, outcome: 'HISTORY_LAGGING' };
    if (typeof read === 'number') spent = read;
    else refundMissed = true;
  }
  let sla = followed === terms.pauseOnHold ? current : { ...current, pauseOnHoldFollowed: terms.pauseOnHold };
  sla = keepTicketSla(sla, facts, terms, now);
  if (spent !== null) sla = capTicketSla(sla, spent, now, calendar);
  return { sla, outcome: sla === current ? 'UNCHANGED' : refundMissed ? 'CHANGED_NO_REFUND' : 'CHANGED' };
}

/** ADR-0168: each clock keeps at most `cap` minutes, and the notices of the ones that got time back are armed again for where they stand now. */
function capTicketSla(sla: TicketSlaSnapshot, cap: number, at: Date, calendar: ClockCalendar): TicketSlaSnapshot {
  const firstResponse = sla.firstResponse === null ? null : capClock(sla.firstResponse, cap, at, calendar);
  const resolution = capClock(sla.resolution, cap, at, calendar);
  if (firstResponse === sla.firstResponse && resolution === sla.resolution) return sla;
  const capped = { ...sla, firstResponse, resolution };
  // A paused clock keeps its notices whatever it counted; one that got time back is judged as if it ran from now.
  const asRunning = (clock: SlaClockSnapshot, before: SlaClockSnapshot | null): SlaClockSnapshot => (clock === before ? clock : { ...clock, state: 'RUNNING', since: at });
  const judged = { ...capped, firstResponse: firstResponse === null ? null : asRunning(firstResponse, sla.firstResponse), resolution: asRunning(resolution, sla.resolution) };
  return { ...capped, noticesSent: rearmedNotices(judged, at, calendar) };
}

/**
 * The clocks take the targets of `terms` for the priority the ticket has now, counted from their start (the elapsed time does not change), and keep them from
 * then on, with the id of the policy they came from (ADR-0060). A met first response is final and keeps its target; a stopped resolution takes the new one
 * only when `stoppedResolutionToo` (ADR-0060 §8.9: it resumes with it if the ticket is reopened). Then the clocks are kept as usual.
 */
export function retargetTicketSla(sla: TicketSlaSnapshot, facts: SlaFacts, terms: TicketSlaTerms, stoppedResolutionToo: boolean, now: Date): TicketSlaSnapshot {
  const targets = terms.targets[facts.priority];
  const calendar = clockCalendarOf(terms);
  const retarget = (clock: SlaClockSnapshot, targetMinutes: number, retargetMet: boolean): SlaClockSnapshot => {
    if (clock.metAt === null) return steerClock(clock, goalOfState(clock.state), targetMinutes, now, calendar);
    return retargetMet ? retargetStoppedClock(clock, targetMinutes, now) : clock;
  };
  const firstResponse = sla.firstResponse === null ? null : retarget(sla.firstResponse, targets.firstResponseMinutes, false); // ADR-0135: no clock, no target
  const resolution = retarget(sla.resolution, targets.resolutionMinutes, stoppedResolutionToo);
  return keepTicketSla({ ...sla, policyId: terms.policyId, firstResponse, resolution }, facts, terms, now);
}

/**
 * ADR-0059 §3: the product's calendar changed, so every clock that has been running since before the change counts the time still to run with the new one:
 * the minutes it counted (with the calendar it replaced, until the change) are kept and its due instant is computed again from `now`. Paused and stopped
 * clocks have no due instant (they take the calendar in force when they run again). Idempotent: a clock rebased after the change is not touched again.
 */
export function rescheduleTicketSla(sla: TicketSlaSnapshot, terms: TicketSlaTerms, now: Date): TicketSlaSnapshot {
  const changedAt = lastCalendarChangeOf(terms);
  if (changedAt === null) return sla;
  const calendar = clockCalendarOf(terms);
  const rebase = (clock: SlaClockSnapshot): SlaClockSnapshot => (clock.state === 'RUNNING' && clock.since < changedAt ? rebaseClock(clock, now, calendar) : clock);
  const firstResponse = sla.firstResponse === null ? null : rebase(sla.firstResponse);
  const resolution = rebase(sla.resolution);
  return firstResponse === sla.firstResponse && resolution === sla.resolution ? sla : { ...sla, firstResponse, resolution };
}

/**
 * ADR-0058 §5: a notice the scheduler says is due, checked again against the clock as it is now: a task that outlived a change is `NONE` and an early one is
 * `NOT_DUE`. A due notice is remembered, so it is never repeated; an at-risk one of a clock that already breached is only that (`SUPPRESSED`): the breach
 * notice says more.
 */
export function noteTicketSlaNotice(sla: TicketSlaSnapshot, notice: SlaNotice, terms: TicketSlaTerms, now: Date): NotedSlaNotice {
  const calendar = clockCalendarOf(terms);
  const dueAt = slaNoticeInstantOf(sla, notice, calendar);
  const clock = liveSlaClockOf(sla, notice.clock); // ADR-0135: none for a missing or suspended clock
  if (dueAt === null || clock === null) return { outcome: 'NONE' };
  if (dueAt > now) return { outcome: 'NOT_DUE', dueAt };
  const noted = { ...sla, noticesSent: [...sla.noticesSent, slaNoticeKeyOf(notice)] };
  if (notice.kind === SlaNoticeKind.AT_RISK && standingOf(clock, now, calendar) === SlaStanding.BREACHED) return { outcome: 'SUPPRESSED', sla: noted };
  return { outcome: 'SENT', sla: noted, targetMinutes: clock.targetMinutes };
}
