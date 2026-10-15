import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TRIAGE_PREFIX } from '../domain/ticket-number.js';
import { ProductNotAcceptingTicketsError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { TicketNotInTriageError } from '../domain/triage.errors.js';
import { loadTicket } from './load-ticket.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface TriageTicketCommand {
  /** An agent with a team (ADR-0051), authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The product the ticket goes to: any product of the organization that takes tickets. */
  readonly productId: string;
  /** The version of the ticket the agent read (`GET /v1/triage/tickets/:id`); a ticket that changed since is refused. Left out, the current one. */
  readonly expectedVersion?: number;
  readonly correlationId?: string;
}

export interface TriageTicketResult {
  readonly ticketId: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
}

export type TriageTicketError =
  | TicketNotFoundError
  | TicketNotInTriageError
  | TicketNotModifiableError
  | ProductNotAcceptingTicketsError
  | InvalidTicketDataError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * `TriageTicket` (ADR-0018, docs/04 "Clasificar ticket de triage"): any agent of the organization with a team (ADR-0051) classifies a ticket that has no product into any product
 * of the organization that takes tickets, whatever their own memberships (they lose sight of it afterwards unless they belong to its help desk). The ticket gets the
 * product's level-1 team as its owner for good (ADR-0025, through `ProductIntakeDirectory`, the rule `OpenTicket` uses), the product's default NEW status on the CURRENT
 * workflow version, and keeps its `TRI-` number and creation instant (the SLA counts the time in triage). Nothing is sent to the customer (ADR-0050: no acknowledgement
 * at classification) and nobody is notified yet. Whoever does not work the queue, and a ticket that never was in it, get "not found".
 *
 * Idempotent: classifying a ticket that already went to the same product answers the same, writing nothing, even after its product team discarded it; to another
 * product it is `TICKET_NOT_IN_TRIAGE`. Two requests at once (a double click): the optimistic version lets one write, and the other reads again and answers the
 * same. A client that names the version it read (`expectedVersion`) is refused when the ticket changed since (a note, a discard), unless it went to that same product.
 */
export class TriageTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly intake: ProductIntakeDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: TriageTicketCommand): Promise<Result<TriageTicketResult, TriageTicketError>> {
    const first = await this.attempt(command);
    // A double click: both requests read the ticket in triage and the second one loses the optimistic write. Read again once, in a new unit of work: now it
    // answers the success of the first (the same product) or refuses for what is true now (another product). Never the race itself.
    return first.isErr() && first.unwrapErr() instanceof ConcurrencyError && command.expectedVersion === undefined ? this.attempt(command) : first;
  }

  private async attempt(command: TriageTicketCommand): Promise<Result<TriageTicketResult, TriageTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<TriageTicketResult, TriageTicketError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const wasInTriage = isTriageTicket(ticket) || ticket.number.startsWith(`${TRIAGE_PREFIX}-`); // a TRI- number is kept for good after classification
      if (!wasInTriage || !this.access.canWorkTriage(command.actor)) return Err(new TicketNotFoundError());

      const productId = canonicalUuid(command.productId);
      if (!isTriageTicket(ticket)) return productId !== undefined && ticket.productId === productId ? Ok(resultOf(ticket)) : Err(new TicketNotInTriageError());
      if (command.expectedVersion !== undefined && command.expectedVersion !== ticket.version) return Err(new ConcurrencyError('Ticket', ticket.id));
      const intake = productId === undefined ? undefined : await this.intake.intakeFor(productId);
      if (intake === undefined || intake.isNone()) return Err(new ProductNotAcceptingTicketsError(productId ?? 'unknown'));

      const { ownerTeamId, statusId, workflowVersion } = intake.unwrap();
      const triaged = ticket.triage({ productId: intake.unwrap().productId, ownerTeamId, statusId, workflowVersion }, ctx);
      if (triaged.isErr()) return triaged;
      await this.sla.start(ticket, ctx); // the product's clocks, counting from the creation: the time in triage counts (ADR-0058 §8)
      const saved = await this.tickets.save(ticket);
      if (saved.isErr()) return saved;
      return Ok(resultOf(ticket));
    });
  }
}

/**
 * What the ticket is now: its product, owner team and the status it is in. A classified ticket its product team discarded since is in no status: it answers the
 * place it had, as a discarded ticket is read (ADR-0024), so that a retry of the classification gets the same success.
 */
function resultOf(ticket: Ticket): TriageTicketResult {
  const s = ticket.toSnapshot();
  const place = s.state.type === 'PRODUCT' ? s.state : s.state.type === 'DISCARDED' ? s.state.previous : null;
  if (s.productId === null || s.ownerTeamId === null || place === null) throw new Error(`The ticket ${s.id} was classified and has no product`); // the domain gives it one
  return { ticketId: s.id, productId: s.productId, ownerTeamId: s.ownerTeamId, statusId: place.statusId, statusCategory: place.statusCategory };
}
