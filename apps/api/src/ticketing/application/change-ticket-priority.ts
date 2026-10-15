import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { PriorityChangeNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface ChangeTicketPriorityCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** One of the fixed priorities (ADR-0020); anything else is invalid ticket data naming `priority`. */
  readonly priority: string;
  readonly correlationId?: string;
}

export type ChangeTicketPriorityError = TicketNotFoundError | PriorityChangeNotAllowedError | InvalidTicketDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * `ChangeTicketPriority` (A7): the help desk sets how urgent a ticket is. Who may: the members of the ticket's OWNER team with at least AGENT in the product (the policy, the same as
 * for the subject and for discarding); whoever does not see the ticket is told it does not exist, and one who sees it and may not (a SUPERVISOR outside the team, the customer) is
 * refused. It is internal: nothing is sent to the customer. A CLOSED or DISCARDED ticket takes nothing, as for a subject. The event and the audit entry carry the ticket, its product
 * and the two priorities (a closed set, not personal data); setting the priority the ticket already has writes nothing. The stored rank the list sorts by follows the priority on every save.
 */
export class ChangeTicketPriority {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: ChangeTicketPriorityCommand): Promise<Result<void, ChangeTicketPriorityError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ChangeTicketPriorityError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canChangePriority(command.actor, ticket)) return Err(new PriorityChangeNotAllowedError());

      const changed = ticket.changePriority(command.priority, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok(undefined); // the priority it already has: nothing to write
      await this.sla.recalculate(ticket, ctx); // ADR-0059 §2: the targets in force now for the new priority, from the start of the clocks
      return this.tickets.save(ticket);
    });
  }
}
