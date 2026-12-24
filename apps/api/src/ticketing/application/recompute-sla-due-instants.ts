import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { HoldPauseOutcome, Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { clockCalendarOf, lastCalendarChangeOf } from '../domain/ticket-sla.js';
import type { ProductSlaTerms, SlaTermsDirectory } from './ports/sla-terms.directory.js';
import type { SlaNoticeTasks } from './sla-notice-tasks.js';
import type { TicketStatusHistoryReader } from './ports/ticket-status-history.reader.js';

export interface RecomputeSlaDueInstantsCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface RecomputeSlaDueInstantsDeps {
  readonly tickets: TicketRepository;
  readonly terms: SlaTermsDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** ADR-0058 §5: the at-risk and breach tasks of a rebased clock move with its due instant, in the ticket's unit of work. */
  readonly notices: SlaNoticeTasks;
  /** ADR-0168: where each ticket has been, what turning the on-hold pause on gives back. */
  readonly history: TicketStatusHistoryReader;
  /** How many tickets are read at a time; 100 by default. */
  readonly pageSize?: number;
}

const PAGE_SIZE = 100;
/** Attempts per ticket when another write of it wins in between (an agent moved it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
/** A calendar changed again while this ran: it starts over with the newest change, a few times at most (the next task covers the rest). */
const MAX_ROUNDS = 3;
/** ADR-0168: how long the task waits for the histories still on their way before it looks again. */
const HISTORY_RETRY_MS = 30_000;

export interface RecomputeSlaDueInstantsResult {
  readonly rescheduled: number;
  readonly complete: boolean;
  /** How long to wait before running again; absent, at once. */
  readonly retryAfterMs?: number;
}

/**
 * ADR-0059 §3: after a change of a product's calendar, every clock of its tickets that has been running since before the change counts the time still to run
 * with the new calendar: its due instant is computed again from now, and the time it counted (with the calendar it replaced, until the change) is kept. Run by
 * the scheduler task `ticketing.recompute-sla-due` (one per product at a time), which `products.sla-configured` schedules.
 *
 * Idempotent: a rebased clock has been running since after the change, so the store no longer answers its ticket, and running it again writes nothing. Each
 * ticket is its own unit of work, so a page never holds a lock on many tickets; one that another write changed in between is loaded again. When the calendar
 * changed again while it ran, it starts over with the newest change.
 */
export class RecomputeSlaDueInstants {
  constructor(private readonly deps: RecomputeSlaDueInstantsDeps) {}

  /**
   * `complete` is false when the calendar was still changing after the last round: the task runs again (`RESCHEDULED`, keeping its per-product key) rather than
   * report a success it did not reach. The same when the history of a ticket has not caught up with it (ADR-0168), after `retryAfterMs`.
   */
  async execute(command: RecomputeSlaDueInstantsCommand): Promise<RecomputeSlaDueInstantsResult> {
    let switched = await this.switchAll(command);
    switched += await this.switchFirstResponseAll(command);
    const hold = await this.switchHoldPauseAll(command);
    const calendar = await this.rebaseAll(command, switched + hold.switched);
    return hold.waiting ? { rescheduled: calendar.rescheduled, complete: false, retryAfterMs: HISTORY_RETRY_MS } : calendar;
  }

  private async rebaseAll(command: RecomputeSlaDueInstantsCommand, done: number): Promise<RecomputeSlaDueInstantsResult> {
    let rescheduled = done;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const terms = await this.termsWithChange(command.productId);
      if (terms === undefined) return { rescheduled, complete: true };
      rescheduled += await this.rescheduleAll(command, terms);
      const now = await this.termsWithChange(command.productId);
      if (now !== undefined && lastCalendarChangeOf(now)?.getTime() === lastCalendarChangeOf(terms)?.getTime()) return { rescheduled, complete: true };
    }
    return { rescheduled, complete: false };
  }

  /**
   * ADR-0058 §8 (product decision of 2026-10-15): the product's SLA was turned off or on, so every ticket whose clocks are not suspended as it says follows it
   * (`Ticket.followSlaSwitch`), with its notices. Idempotent: a ticket that follows it already is not answered by the store again.
   */
  private async switchAll(command: RecomputeSlaDueInstantsCommand): Promise<number> {
    const found = await this.deps.terms.termsOf(command.productId, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
    if (found.isNone()) return 0;
    const terms = found.unwrap();
    let switched = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.tickets.findIdsWithSlaSwitchPending(command.productId, terms.enabled, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return switched;
      for (const id of ids) if (await this.changeOne(command.tenantId, id, terms, (ticket) => ticket.followSlaSwitch(terms.enabled))) switched += 1;
      after = ids.at(-1);
    }
  }

  /**
   * ADR-0135 §3: the product stopped measuring the first response, or measures it again, so the first-response clock of every ticket that has one and does not
   * follow it yet is suspended or lifted (`Ticket.followFirstResponseSwitch`), with its notices. Independent of the whole-SLA switch. Idempotent and paged like it.
   * A ticket created while the product did not measure it has no such clock and is never visited.
   */
  private async switchFirstResponseAll(command: RecomputeSlaDueInstantsCommand): Promise<number> {
    const found = await this.deps.terms.termsOf(command.productId, null); // the switch is the product's: every policy shares it
    if (found.isNone()) return 0;
    const terms = found.unwrap();
    let switched = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.tickets.findIdsWithFirstResponseSwitchPending(command.productId, terms.measureFirstResponse, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return switched;
      for (const id of ids) if (await this.changeOne(command.tenantId, id, terms, (ticket) => ticket.followFirstResponseSwitch(terms.measureFirstResponse))) switched += 1;
      after = ids.at(-1);
    }
  }

  /**
   * ADR-0168: the product's `pauseOnHold` changed, so every open ticket that does not follow it yet does (`Ticket.followHoldPause`), with its notices; turned
   * on, from its history. Idempotent and paged like the switches above. `waiting` when a ticket is left for later because its history is still on its way.
   */
  private async switchHoldPauseAll(command: RecomputeSlaDueInstantsCommand): Promise<{ switched: number; waiting: boolean }> {
    const found = await this.deps.terms.termsOf(command.productId, null); // the pause is the product's: every policy shares it
    if (found.isNone()) return { switched: 0, waiting: false };
    const terms = found.unwrap();
    let switched = 0;
    let waiting = false;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.tickets.findIdsWithHoldPauseSwitchPending(command.productId, terms.pauseOnHold, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return { switched, waiting };
      for (const id of ids) {
        let outcome: HoldPauseOutcome = 'UNCHANGED';
        const changed = await this.changeOne(command.tenantId, id, terms, async (ticket, ctx) => {
          outcome = ticket.followHoldPause(terms, terms.pauseOnHold ? await this.deps.history.stepsOf(ticket.id) : [], ctx);
          return outcome === 'CHANGED' || outcome === 'CHANGED_NO_REFUND';
        });
        if (changed) switched += 1;
        if ((outcome as HoldPauseOutcome) === 'HISTORY_LAGGING') waiting = true;
        if (changed && (outcome as HoldPauseOutcome) === 'CHANGED_NO_REFUND') this.deps.logger.warn('sla_hold_refund_skipped', { ticketId: id, productId: command.productId });
      }
      after = ids.at(-1);
    }
  }

  private async termsWithChange(productId: string): Promise<ProductSlaTerms | undefined> {
    const found = await this.deps.terms.termsOf(productId, null);
    return found.isSome() && lastCalendarChangeOf(found.unwrap()) !== null ? found.unwrap() : undefined;
  }

  /** One pass in id order, with a cursor: a ticket that cannot be rebased (gone, or not matching any more) is passed by and reported, never read again. */
  private async rescheduleAll(command: RecomputeSlaDueInstantsCommand, terms: ProductSlaTerms): Promise<number> {
    const changedAt = lastCalendarChangeOf(terms) as Date; // termsWithChange answers only terms with one
    let rescheduled = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.tickets.findIdsWithSlaRunningSince(command.productId, changedAt, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return rescheduled;
      for (const id of ids) {
        if (await this.changeOne(command.tenantId, id, terms, (ticket, ctx) => ticket.rescheduleSlaClocks(terms, ctx))) rescheduled += 1;
        else this.deps.logger.warn('sla_recompute_ticket_skipped', { ticketId: id, productId: command.productId });
      }
      after = ids.at(-1);
    }
  }

  /** One ticket in a unit of work of its own: `change` answers whether it changed it; then it is saved and its notices follow its clocks. */
  private async changeOne(tenantId: TenantId, ticketId: string, terms: ProductSlaTerms, change: (ticket: Ticket, ctx: DomainContext) => boolean | Promise<boolean>): Promise<boolean> {
    for (let attempt = 1; ; attempt += 1) {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'sla-calendar-change' } });
      const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
        const found = await this.deps.tickets.findById(ticketId);
        if (found.isNone()) return Ok(false);
        const ticket = found.unwrap();
        const before = ticket.slaClocks;
        if (!(await change(ticket, ctx))) return Ok(false);
        const saved = await this.deps.tickets.save(ticket);
        if (saved.isOk()) {
          await this.deps.notices.follow(ticket.id, before, ticket.slaClocks, clockCalendarOf(terms));
          return Ok(true);
        }
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error);
        throw error; // saving an existing ticket cannot hit a key of intake: a bug of ours
      });
      // A conflict past the last attempt is thrown: the scheduler runs the task again, and what is done stays done.
      if (outcome.isOk()) return outcome.unwrap();
      if (attempt >= MAX_ATTEMPTS) throw outcome.unwrapErr();
    }
  }
}
