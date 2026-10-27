import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { SatisfactionSurveySuppressNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface SetTicketSatisfactionSurveySuppressedCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly suppressed: boolean;
  readonly correlationId?: string;
}

export type SetTicketSatisfactionSurveySuppressedError =
  | TicketNotFoundError
  | SatisfactionSurveySuppressNotAllowedError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * ADR-0086 §4: the owner help desk marks a ticket so it never receives a satisfaction survey while the flag is on. Who may: the members of the ticket's OWNER team with at
 * least AGENT in the product (as for discarding it). A CLOSED or DISCARDED ticket takes nothing. Idempotent.
 */
export class SetTicketSatisfactionSurveySuppressed {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetTicketSatisfactionSurveySuppressedCommand): Promise<Result<void, SetTicketSatisfactionSurveySuppressedError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetTicketSatisfactionSurveySuppressedError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canSuppressSatisfactionSurvey(command.actor, ticket)) return Err(new SatisfactionSurveySuppressNotAllowedError());

      const changed = ticket.setSatisfactionSurveySuppressed(command.suppressed, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok(undefined);
      return this.tickets.save(ticket);
    });
  }
}
