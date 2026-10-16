import type { Clock } from '../../shared/kernel/clock.js';
import { SlaClockState, standingOf } from '../domain/sla-clock.js';
import type { ClockCalendar, SlaClockSnapshot, SlaStanding } from '../domain/sla-clock.js';
import { clockCalendarOf } from '../domain/ticket-sla.js';
import type { TicketSlaSnapshot } from '../domain/ticket-sla.js';
import type { SlaTermsDirectory } from './ports/sla-terms.directory.js';

/** Where a clock is, as the panel reads it (ADR-0058 §4): counting, paused, met, or stopped without being met (a ticket solved before its first response). */
export type SlaClockReadState = 'RUNNING' | 'PAUSED' | 'MET' | 'STOPPED';

/** One customer clock of a ticket at the instant of the request: where it is, how it stands (`standingOf`) and its instants. */
export interface SlaClockView {
  readonly state: SlaClockReadState;
  readonly standing: SlaStanding;
  /** While it runs: when it reaches its target (in the past once it breached). */
  readonly dueAt: Date | null;
  readonly breachedAt: Date | null;
  readonly metAt: Date | null;
}

export interface TicketSlaView {
  readonly firstResponse: SlaClockView;
  readonly resolution: SlaClockView;
}

/** Reads the clocks of tickets of the products it was made for; `undefined` for a ticket without clocks or of a product whose SLA is off now. */
export type TicketSlaViewer = (productId: string, sla: TicketSlaSnapshot | null) => TicketSlaView | undefined;

function viewOf(clock: SlaClockSnapshot, at: Date, calendar: ClockCalendar): SlaClockView {
  const state: SlaClockReadState = clock.metAt !== null ? 'MET' : clock.state === SlaClockState.STOPPED ? 'STOPPED' : clock.state;
  return { state, standing: standingOf(clock, at, calendar), dueAt: clock.dueAt, breachedAt: clock.breachedAt, metAt: clock.metAt };
}

/**
 * ADR-0058 §4, §8: the SLA of a ticket as the inbox and the detail show it, computed when it is read from the stored clocks and the instant of the request (a
 * clock's standing changes with time alone, so it is never stored). A ticket shows none when it has no clocks, or when its product's SLA is off now (§8: no
 * badge); its clocks still exist and come back when the SLA is turned on again. One instant and one question per product for a whole page.
 */
export class TicketSlaReadout {
  constructor(
    private readonly terms: SlaTermsDirectory,
    private readonly clock: Clock,
  ) {}

  async viewerFor(productIds: Iterable<string>): Promise<TicketSlaViewer> {
    const at = this.clock.now();
    const calendars = new Map<string, ClockCalendar>();
    for (const productId of new Set(productIds)) {
      const found = await this.terms.termsOf(productId, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
      if (found.isSome() && found.unwrap().enabled) calendars.set(productId, clockCalendarOf(found.unwrap()));
    }
    return (productId, sla) => {
      const calendar = calendars.get(productId);
      if (sla === null || calendar === undefined) return undefined;
      return { firstResponse: viewOf(sla.firstResponse, at, calendar), resolution: viewOf(sla.resolution, at, calendar) };
    };
  }

  /** The instant of the request: what «Vencidos» compares with. */
  now(): Date {
    return this.clock.now();
  }
}
