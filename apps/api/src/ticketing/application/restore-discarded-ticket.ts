import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { ProductPlace } from '../domain/ticket-vocabulary.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { ProductNotAcceptingTicketsError, TicketDiscardNotAllowedError, TicketNotFoundError, TicketNotRestorableError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface RestoreDiscardedTicketCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly correlationId?: string;
}

export interface RestoreDiscardedTicketResult {
  readonly statusId: string;
  /** Always `NEW`: a restored ticket is one nobody has worked on. */
  readonly statusCategory: StatusCategory;
}

export type RestoreDiscardedTicketError =
  | TicketNotFoundError
  | TicketDiscardNotAllowedError
  | TicketNotRestorableError
  | ProductNotAcceptingTicketsError
  | InvalidTicketDataError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * `RestoreDiscardedTicket` (ADR-0024): the same people as the discard (the members of the owner team with at least AGENT; whoever does
 * not see the ticket is told it does not exist), within 30 days of the discard. The ticket goes back to the NEW status it had, on the
 * workflow version it ran on. When that status was archived since, it goes to the product's default NEW status. The ADR does not say on
 * which workflow version, and the default status belongs to the current graph and not necessarily to the old one (a ticket put there on
 * an old version could not leave it), so it runs on the CURRENT version, as a ticket out of triage does (ADR-0018). Going back to the
 * status it had needs nothing from the product but that the status still takes tickets; going to the default one needs a product that
 * takes tickets, and says so (`ProductNotAcceptingTicketsError`) when it does not. The SLA still counts from the creation of the ticket.
 */
export class RestoreDiscardedTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly intake: ProductIntakeDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0059 §4): paused while the ticket is discarded, resumed when it is restored. */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: RestoreDiscardedTicketCommand): Promise<Result<RestoreDiscardedTicketResult, RestoreDiscardedTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<RestoreDiscardedTicketResult, RestoreDiscardedTicketError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canDiscard(command.actor, ticket)) return Err(new TicketDiscardNotAllowedError());

      const restorable = ticket.restorable(ctx); // the ticket's own facts (discarded, inside the window) come before anything the products context is asked
      if (restorable.isErr()) return restorable;
      const place = await this.placeFor(ticket.productId as string, restorable.unwrap().previous);
      if (place.isErr()) return place;
      const restored = ticket.restore(place.unwrap(), ctx);
      if (restored.isErr()) return restored;
      await this.sla.keep(ticket, ctx); // ADR-0059 §4: the clocks resume with the time they had; the time discarded does not count
      const saved = await this.tickets.save(ticket);
      if (saved.isErr()) return saved;
      return Ok({ statusId: place.unwrap().statusId, statusCategory: StatusCategory.NEW });
    });
  }

  private async placeFor(productId: string, previous: ProductPlace): Promise<Result<ProductPlace, ProductNotAcceptingTicketsError>> {
    if (await this.statuses.isActive(productId, previous.statusId)) return Ok(previous);
    const intake = await this.intake.intakeFor(productId);
    if (intake.isNone()) return Err(new ProductNotAcceptingTicketsError(productId));
    return Ok({ statusId: intake.unwrap().statusId, statusCategory: StatusCategory.NEW, workflowVersion: intake.unwrap().workflowVersion });
  }
}
