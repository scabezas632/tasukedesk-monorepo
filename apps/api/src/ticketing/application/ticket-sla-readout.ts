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
  /** ADR-0135 §5: `null` when the ticket has no first-response clock or has it suspended: the badge shows the resolution alone. */
  readonly firstResponse: SlaClockView | null;
  readonly resolution: SlaClockView;
}

/**
 * ADR-0060 §8.6, §8.8: the SLA policy the clocks of a ticket kept, as the agent's detail shows it: its id, its name, or `null` and `policyDeleted` once the
 * product deleted it (the clocks keep its targets). Never in a customer view nor in a list row.
 */
export interface TicketSlaPolicyView {
  readonly policyId: string;
  readonly policyName: string | null;
  readonly policyDeleted: boolean;
}

/** The SLA of the agent's detail of a ticket: the clocks and, for clocks that know it, the policy they kept. */
export type TicketSlaDetailView = TicketSlaView & Partial<TicketSlaPolicyView>;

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
    const unmeasured = new Set<string>(); // ADR-0135 §5: products whose live terms do not measure the first response, whatever the ticket's own flag still says
    for (const productId of new Set(productIds)) {
      const found = await this.terms.termsOf(productId, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
      if (found.isSome() && found.unwrap().enabled) calendars.set(productId, clockCalendarOf(found.unwrap()));
      if (found.isSome() && !found.unwrap().measureFirstResponse) unmeasured.add(productId);
    }
    return (productId, sla) => {
      const calendar = calendars.get(productId);
      if (sla === null || calendar === undefined) return undefined;
      return { firstResponse: sla.firstResponse === null || sla.firstResponseSuspended || unmeasured.has(productId) ? null : viewOf(sla.firstResponse, at, calendar), resolution: viewOf(sla.resolution, at, calendar) };
    };
  }

  /** ADR-0060 §8.6, §8.8: the policy clocks kept, named as the product names it now; `undefined` for clocks that kept none (stored before ADR-0060). */
  async policyOf(productId: string, sla: TicketSlaSnapshot): Promise<TicketSlaPolicyView | undefined> {
    if (sla.policyId === null) return undefined;
    const name = (await this.terms.policyNamesOf(productId)).get(sla.policyId);
    return { policyId: sla.policyId, policyName: name ?? null, policyDeleted: name === undefined };
  }

  /** The instant of the request: what «Vencidos» compares with. */
  now(): Date {
    return this.clock.now();
  }
}
