import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { changeOutcomeOf, refusedChange } from './move-ticket-to-category.js';
import type { TicketChangeResult } from './move-ticket-to-category.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { loadTicketToMove } from './transition-ticket.js';
import type { TransitionTicket } from './transition-ticket.js';

export interface MoveTicketToStatusDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly transition: Pick<TransitionTicket, 'execute'>;
}

export interface MoveTicketToStatusCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly toStatusId: string;
  readonly correlationId?: string;
}

/**
 * The change of an automation to one status (ADR-0144 §2): `TransitionTicket`, the use case of the change by hand, for a ticket that may already be there. By hand
 * a status the ticket is in is no transition of its workflow and is refused; a rule asks for where the ticket must be, so it is unchanged. The refusals
 * `TransitionTicket` gives before it reads the workflow (not found, not modifiable) come first, as they do in a change by category.
 */
export class MoveTicketToStatus {
  constructor(private readonly deps: MoveTicketToStatusDeps) {}

  async execute(command: MoveTicketToStatusCommand): Promise<TicketChangeResult> {
    const { actor, ticketId, toStatusId, correlationId } = command;
    const loaded = await loadTicketToMove(this.deps.tickets, this.deps.access, actor, ticketId);
    if (loaded.isErr()) return refusedChange(ticketId, loaded.unwrapErr());
    const place = loaded.unwrap().placeInWorkflow();
    if (place.isErr()) return refusedChange(ticketId, place.unwrapErr());
    if (place.unwrap().statusId === canonicalUuid(toStatusId)) return { ticketId, outcome: 'UNCHANGED' };
    const moved = await this.deps.transition.execute({ actor, ticketId, toStatusId, ...(correlationId !== undefined && { correlationId }) });
    return changeOutcomeOf(ticketId, moved, () => true);
  }
}
