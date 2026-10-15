import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { calendarAcross } from './sla-clock.js';
import type { ClockCalendar, SlaClockGoal, SlaClockSnapshot } from './sla-clock.js';
import type { TicketPriority } from './ticket-vocabulary.js';

/** ADR-0058 §1: the customer's two targets for one priority, in business minutes. */
export interface SlaTargets {
  readonly firstResponseMinutes: number;
  readonly resolutionMinutes: number;
}

/** What the clocks of a ticket need of its product's SLA, as configured now (§8: a running clock uses the targets in force when it is recalculated). */
export interface TicketSlaTerms {
  /** The product's business calendar (§2). */
  readonly calendar: BusinessCalendar;
  /** Whether a status of category ON_HOLD pauses the customer's clocks (§3; off by default). */
  readonly pauseOnHold: boolean;
  readonly targets: Readonly<Record<TicketPriority, SlaTargets>>;
  /** ADR-0059 §3: the calendar the last change replaced and when; the time before that instant is business time of the previous calendar. */
  readonly calendarChange?: { readonly previous: BusinessCalendar; readonly at: Date } | null;
}

/** The calendar the clocks count with: the product's, and before its last change, the one it replaced (ADR-0059 §3). */
export function clockCalendarOf(terms: TicketSlaTerms): ClockCalendar {
  const change = terms.calendarChange ?? null;
  return change === null ? terms.calendar : calendarAcross(change.previous, change.at, terms.calendar);
}

/**
 * The customer's SLA on a ticket (ADR-0058 §1, §3, §8): two clocks, and whether a reply marked «Esperar respuesta del cliente» that reached the customer while
 * the ticket was escalated pauses them until the customer writes or the escalation window closes. `null` on the ticket when it has no clock: its product's
 * SLA was off when it entered it (creation or triage), or it never entered one.
 */
export interface TicketSlaSnapshot {
  readonly pausedForCustomerReply: boolean;
  readonly firstResponse: SlaClockSnapshot;
  readonly resolution: SlaClockSnapshot;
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

export function copyTicketSla(sla: TicketSlaSnapshot | null): TicketSlaSnapshot | null {
  return sla === null ? null : { pausedForCustomerReply: sla.pausedForCustomerReply, firstResponse: copyClock(sla.firstResponse), resolution: copyClock(sla.resolution) };
}
