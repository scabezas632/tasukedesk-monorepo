import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { SlaNoticeOutcome } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { SlaNotice } from '../domain/ticket-sla.js';
import type { SlaTermsDirectory } from './ports/sla-terms.directory.js';

export interface NoteSlaNoticeCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  readonly notice: SlaNotice;
}

export interface NoteSlaNoticeDeps {
  readonly tickets: TicketRepository;
  readonly terms: SlaTermsDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** Attempts when another write of the ticket wins in between (an agent moved it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
const NONE: SlaNoticeOutcome = { outcome: 'NONE' };

/**
 * ADR-0058 §5: the at-risk or breach task of a clock reached its instant (`ticketing.sla-notice`). The ticket decides again from the clock as it is now
 * (`Ticket.noteSlaNotice`), as the system: a due notice records `ticketing.sla-at-risk` or `ticketing.sla-breached`, which the notifications context turns
 * into the bell's notices, and is kept so it is never repeated; a stale task changes nothing. A product whose SLA is off now gets no notice, as its tickets
 * show no badge (§8). Nothing here knows who is told: that is the notifications policy's.
 */
export class NoteSlaNotice {
  constructor(private readonly deps: NoteSlaNoticeDeps) {}

  async execute(command: NoteSlaNoticeCommand): Promise<SlaNoticeOutcome> {
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return NONE;
    for (let attempt = 1; ; attempt += 1) {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'sla-notice' } });
      const result = await this.deps.unitOfWork.run(async (): Promise<Result<SlaNoticeOutcome, ConcurrencyError>> => {
        const found = await this.deps.tickets.findById(ticketId);
        if (found.isNone()) return Ok(NONE);
        const ticket = found.unwrap();
        if (ticket.productId === null) return Ok(NONE);
        const terms = await this.deps.terms.termsOf(ticket.productId, ticket.companyId);
        if (terms.isNone() || !terms.unwrap().enabled) return Ok(NONE);
        if (command.notice.clock === 'FIRST_RESPONSE' && !terms.unwrap().measureFirstResponse) return Ok(NONE); // ADR-0135 §4: before the walk suspends the clock, a product that stopped measuring it sends none
        const outcome = ticket.noteSlaNotice(command.notice, terms.unwrap(), ctx);
        if (outcome.outcome !== 'SENT' && outcome.outcome !== 'SUPPRESSED') return Ok(outcome);
        const saved = await this.deps.tickets.save(ticket);
        if (saved.isOk()) return Ok(outcome);
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error);
        throw error; // saving an existing ticket cannot hit a key of intake: a bug of ours
      });
      if (result.isOk()) return result.unwrap();
      // A conflict past the last attempt is thrown: the scheduler runs the task again, and the ticket decides again then.
      if (attempt >= MAX_ATTEMPTS) throw result.unwrapErr();
    }
  }
}
