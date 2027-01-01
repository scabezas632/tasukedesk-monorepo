import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import { MAX_RELATED_TICKETS, TicketRelation } from '../domain/ticket-relation.js';
import type { TicketRelationRepository } from '../domain/ticket-relation.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { RelationLimitReachedError, TicketNotFoundError, TicketNotRelatableError, TicketRelationNotAllowedError } from '../domain/ticketing.errors.js';
import type { TicketNotRelatableReason } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/** What the use cases of related tickets (ADR-0076 §1) need. */
export interface TicketRelationDeps {
  readonly tickets: TicketRepository;
  readonly relations: TicketRelationRepository;
  readonly statuses: StatusDirectory;
  readonly access: TicketAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** A relate or an unrelate of two tickets: an identified actor (golden rule 3), both tickets by the ids the caller typed. */
export interface TicketPairCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly relatedTicketId: string;
  readonly correlationId?: string;
}

/** The refusals a relate and an unrelate share, before any rule of their own. */
export type TicketPairAccessError = TicketNotFoundError | TicketRelationNotAllowedError | TicketNotRelatableError;

/**
 * Loads one ticket the actor works as its owner help desk (ADR-0076 §1, the order of ADR-0066 §1): whoever does not see it is told it does not exist (404), whoever
 * sees it without being of its owner help desk is refused (403).
 */
export async function loadRelatableTicket(deps: TicketRelationDeps, actor: ActorRef, ticketId: string): Promise<Result<Ticket, TicketNotFoundError | TicketRelationNotAllowedError>> {
  const loaded = await loadTicket(deps.tickets, ticketId);
  if (loaded.isErr()) return loaded;
  const ticket = loaded.unwrap();
  if (!deps.access.canRead(actor, ticket)) return Err(new TicketNotFoundError());
  if (!deps.access.canRelate(actor, ticket)) return Err(new TicketRelationNotAllowedError());
  return Ok(ticket);
}

/**
 * Loads the two tickets of a relate or an unrelate, asking BOTH the access rules: 404 for a ticket the actor does not see, 403 for one they see without being of
 * its help desk. The same ticket twice is `SAME_TICKET` once the first one is known to be the actor's.
 */
export async function loadTicketPair(deps: TicketRelationDeps, command: TicketPairCommand): Promise<Result<readonly [Ticket, Ticket], TicketPairAccessError>> {
  const first = await loadRelatableTicket(deps, command.actor, command.ticketId);
  if (first.isErr()) return first;
  const ticket = first.unwrap();
  if (canonicalUuid(command.relatedTicketId) === ticket.id) return Err(new TicketNotRelatableError('SAME_TICKET'));
  const second = await loadRelatableTicket(deps, command.actor, command.relatedTicketId);
  if (second.isErr()) return second;
  return Ok([ticket, second.unwrap()] as const);
}

/** Why the ticket takes no relation now (ADR-0076 §1): in triage, discarded, frozen (ADR-0191 §5) or CLOSED. A SOLVED ticket takes one. */
async function notRelatableReasonOf(statuses: StatusDirectory, ticket: Ticket): Promise<TicketNotRelatableReason | undefined> {
  const state = ticket.ticketState;
  if (state.type === 'PENDING_TRIAGE') return 'PENDING_TRIAGE';
  if (state.type === 'DISCARDED') return 'DISCARDED';
  if (ticket.frozen) return 'FROZEN';
  return (await categoryOfTicket(statuses, ticket)) === StatusCategory.CLOSED ? 'CLOSED' : undefined;
}

export type RelateTicketsError = TicketPairAccessError | RelationLimitReachedError | ConcurrencyError;

export interface TicketsRelated {
  readonly ticketId: string;
  readonly relatedTicketId: string;
  /** `false` when the two were related already and nothing changed (idempotent). */
  readonly related: boolean;
}

/**
 * "Relacionar con otro ticket" (ADR-0076 §1): the owner help desk relates two of its tickets without an escalation. Symmetric (A with B is B with A), direct only,
 * and nothing else changes: no status, no escalation, no notice to the customer.
 *
 * - The access rules of `loadTicketPair`; then a pair related already answers success with no event (idempotent), before any rule of the tickets.
 * - Both tickets take relations (not in triage, discarded or CLOSED; a SOLVED one does) and are of the same product and owner help desk: `TICKET_NOT_RELATABLE`
 *   with the reason. Each one has at most `MAX_RELATED_TICKETS` related tickets (`RELATION_LIMIT_REACHED`), checked on both.
 * - The relation and its event are written together. A concurrent relate of the same pair that won is answered as the idempotent case. The cap is read before the
 *   write, so two concurrent relates of one ticket at the edge may pass it by one: the cap bounds a listing, not an invariant of the domain.
 */
export class RelateTickets {
  constructor(private readonly deps: TicketRelationDeps) {}

  async execute(command: TicketPairCommand): Promise<Result<TicketsRelated, RelateTicketsError>> {
    const { relations, statuses, contexts } = this.deps;
    const loaded = await loadTicketPair(this.deps, command);
    if (loaded.isErr()) return loaded;
    const [ticket, other] = loaded.unwrap();
    const answer = (related: boolean): TicketsRelated => ({ ticketId: ticket.id, relatedTicketId: other.id, related });
    if (await relations.exists(ticket.id, other.id)) return Ok(answer(false));

    for (const each of [ticket, other]) {
      const refusal = await notRelatableReasonOf(statuses, each);
      if (refusal !== undefined) return Err(new TicketNotRelatableError(refusal));
    }
    if (ticket.productId !== other.productId || ticket.ownerTeamId !== other.ownerTeamId) return Err(new TicketNotRelatableError('OTHER_PRODUCT'));
    const counts = await Promise.all([relations.countOf(ticket.id), relations.countOf(other.id)]);
    if (counts.some((count) => count >= MAX_RELATED_TICKETS)) return Err(new RelationLimitReachedError());

    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const made = TicketRelation.relate({ ticketId: ticket.id, relatedTicketId: other.id, productId: ticket.productId as string }, ctx); // both are product tickets here
    if (made.isErr()) return made;
    const added = await relations.add(made.unwrap());
    if (added.isOk()) return Ok(answer(true));
    if (await relations.exists(ticket.id, other.id)) return Ok(answer(false)); // a concurrent relate of the pair won
    return Err(added.unwrapErr());
  }
}
