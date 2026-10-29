import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface FollowContactCompanyByDomainCommand {
  /** Only the system follows a link by domain: the reaction to `contacts.contact-company-changed` with `reason: DOMAIN_ADDED`, never a person's command. */
  readonly actor: Extract<ActorRef, { readonly type: 'SYSTEM' }>;
  readonly contactId: string;
  /** The company the contact was linked to. */
  readonly companyId: string;
  readonly correlationId?: string;
  readonly causationId?: string;
}

/** How many ticket ids are read per page of the walk. The walk is by id, so a ticket that takes the company never moves the next page. */
const WALK_PAGE = 100;

/**
 * ADR-0092 §2 (amends ADR-0060 §4 and §5): once a contact is linked to a company because a domain was added to it, the contact's tickets whose snapshot has NO
 * company take it, in every product and in triage, by the path of a link made from the ticket (ADR-0041): `Ticket.changeContactCompany`, its clocks recomputed
 * from their start with the policy of the company for the current priority (a SOLVED ticket's stopped resolution too, §8.9; `TicketSlaKeeper.retargetForCompany`
 * moves the notices) and its `ticketing.ticket-company-changed`, which retargets the clocks of its open escalations and writes the «empresa» fact of the history in
 * the system's name (§5). A ticket with a company keeps it, even another one; a CLOSED or discarded one is never rewritten. Each ticket is its own unit of work,
 * re-checked on load: a replay, or a ticket that got a company meanwhile, changes nothing. A conflict is returned so that the caller retries; what changed stays
 * changed. Logs ids and the count, never an address (golden rule 7).
 */
export class FollowContactCompanyByDomain {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), recomputed with the new company's policy (ADR-0060 §5). */
    private readonly sla: TicketSlaKeeper,
    private readonly logger: AppLogger,
    private readonly pageSize: number = WALK_PAGE,
  ) {}

  async execute(command: FollowContactCompanyByDomainCommand): Promise<Result<{ changed: number }, ConcurrencyError>> {
    const contactId = canonicalUuid(command.contactId);
    const companyId = canonicalUuid(command.companyId);
    if (contactId === undefined || companyId === undefined) return Ok({ changed: 0 });
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    let changed = 0;
    let afterId: string | undefined;
    for (;;) {
      const ids = await this.tickets.findIdsOfContactWithoutCompany(contactId, this.pageSize, afterId);
      for (const id of ids) {
        const outcome = await this.followOne(id, contactId, companyId, ctx);
        if (outcome.isErr()) return outcome;
        if (outcome.unwrap()) changed += 1;
      }
      if (ids.length < this.pageSize) break;
      afterId = ids[ids.length - 1];
    }
    this.logger.info('tickets_company_followed_by_domain', { contactId, companyId, changed });
    return Ok({ changed });
  }

  /** `true` when this ticket took the company. A ticket that is gone, has a company now, is another contact's, CLOSED or discarded is left as it is. */
  private async followOne(ticketId: string, contactId: string, companyId: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>> {
    return this.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
      const loaded = await loadTicket(this.tickets, ticketId);
      if (loaded.isErr()) return Ok(false);
      const ticket = loaded.unwrap();
      if (ticket.contactId !== contactId || ticket.companyId !== null) return Ok(false);
      if (ticket.changeContactCompany(companyId, await categoryOfTicket(this.statuses, ticket), ctx).isErr()) return Ok(false); // CLOSED or discarded meanwhile
      await this.sla.retargetForCompany(ticket, ctx); // a ticket in triage has no clocks: nothing to recompute
      const saved = await this.tickets.save(ticket);
      if (saved.isOk()) return Ok(true);
      const error = saved.unwrapErr();
      if (error instanceof TicketAlreadyExistsError) {
        // Changing the company touches no unique key; a duplicate is another ticket's problem, and no retry of this event solves it.
        this.logger.warn('ticket_domain_company_skipped', { code: error.code, ticketId, companyId });
        return Ok(false);
      }
      return Err(error);
    });
  }
}
