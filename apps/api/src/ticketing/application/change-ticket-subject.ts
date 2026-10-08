import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { SubjectChangeNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ChangeTicketSubjectCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The new subject (trimmed, NFC, 1 to 200 characters, one line), or `null` to clear it. Personal data: never logged. */
  readonly subject: string | null;
  readonly correlationId?: string;
}

export type ChangeTicketSubjectError = TicketNotFoundError | SubjectChangeNotAllowedError | InvalidTicketDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * `ChangeTicketSubject` (ADR-0039): the help desk rewrites what a ticket is about, or clears it. Who may: the members of the ticket's OWNER team with at least AGENT in the
 * product (the policy); whoever does not see the ticket is told it does not exist, and one who sees it and may not (a SUPERVISOR outside the team, the customer) is refused.
 * It is internal: nothing is sent to the customer, whose view of the ticket has no subject (golden rule 2). A CLOSED or DISCARDED ticket takes nothing. The event and the
 * audit entry carry the ticket and its product, never a word of the subject; setting the subject the ticket already has writes nothing.
 */
export class ChangeTicketSubject {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeTicketSubjectCommand): Promise<Result<void, ChangeTicketSubjectError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ChangeTicketSubjectError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canChangeSubject(command.actor, ticket)) return Err(new SubjectChangeNotAllowedError());

      const changed = ticket.changeSubject(command.subject, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok(undefined); // the subject it already has: nothing to write
      return this.tickets.save(ticket);
    });
  }
}
