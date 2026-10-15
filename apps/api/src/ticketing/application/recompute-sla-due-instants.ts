import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { lastCalendarChangeOf } from '../domain/ticket-sla.js';
import type { ProductSlaTerms, SlaTermsDirectory } from './ports/sla-terms.directory.js';

export interface RecomputeSlaDueInstantsCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface RecomputeSlaDueInstantsDeps {
  readonly tickets: TicketRepository;
  readonly terms: SlaTermsDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** How many tickets are read at a time; 100 by default. */
  readonly pageSize?: number;
}

const PAGE_SIZE = 100;
/** Attempts per ticket when another write of it wins in between (an agent moved it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
/** A calendar changed again while this ran: it starts over with the newest change, a few times at most (the next task covers the rest). */
const MAX_ROUNDS = 3;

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

  async execute(command: RecomputeSlaDueInstantsCommand): Promise<{ rescheduled: number }> {
    let rescheduled = 0;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const terms = await this.termsWithChange(command.productId);
      if (terms === undefined) return { rescheduled };
      rescheduled += await this.rescheduleAll(command, terms);
      const now = await this.termsWithChange(command.productId);
      if (now !== undefined && lastCalendarChangeOf(now)?.getTime() === lastCalendarChangeOf(terms)?.getTime()) return { rescheduled };
    }
    return { rescheduled };
  }

  private async termsWithChange(productId: string): Promise<ProductSlaTerms | undefined> {
    const found = await this.deps.terms.termsOf(productId);
    return found.isSome() && lastCalendarChangeOf(found.unwrap()) !== null ? found.unwrap() : undefined;
  }

  private async rescheduleAll(command: RecomputeSlaDueInstantsCommand, terms: ProductSlaTerms): Promise<number> {
    const changedAt = lastCalendarChangeOf(terms) as Date; // termsWithChange answers only terms with one
    let rescheduled = 0;
    let previous: readonly string[] = [];
    for (;;) {
      const ids = await this.deps.tickets.findIdsWithSlaRunningSince(command.productId, changedAt, this.deps.pageSize ?? PAGE_SIZE);
      if (ids.length === 0) return rescheduled;
      // A page answered twice made no progress: a bug of ours (a clock the domain does not rebase), never a loop without an end.
      if (ids.join() === previous.join()) throw new Error(`The SLA clocks of the product ${command.productId} could not be rescheduled`);
      for (const id of ids) if (await this.rescheduleOne(command.tenantId, id, terms)) rescheduled += 1;
      previous = ids;
    }
  }

  private async rescheduleOne(tenantId: TenantId, ticketId: string, terms: ProductSlaTerms): Promise<boolean> {
    for (let attempt = 1; ; attempt += 1) {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'sla-calendar-change' } });
      const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
        const found = await this.deps.tickets.findById(ticketId);
        if (found.isNone()) return Ok(false);
        const ticket = found.unwrap();
        if (!ticket.rescheduleSlaClocks(terms, ctx)) return Ok(false);
        const saved = await this.deps.tickets.save(ticket);
        if (saved.isOk()) return Ok(true);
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
