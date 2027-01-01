import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/** Where a ticket is: a system state outside any workflow (ADR-0018, ADR-0024) or the category of its status (golden rule 5). */
export type EscalatedTicketPlace = 'PENDING_TRIAGE' | 'DISCARDED' | StatusCategory;

/** What an escalation needs of a ticket: its product, the help desk that owns it (ADR-0025) and where it is. Never its subject, its contact or a message. */
export interface EscalatedTicket {
  readonly id: string;
  /** `null` only in triage. */
  readonly productId: string | null;
  /** `null` only in triage. */
  readonly ownerTeamId: string | null;
  readonly place: EscalatedTicketPlace;
  /** ADR-0191 §5: the data of its person are frozen: it is not escalated, linked nor unlinked. */
  readonly frozen?: boolean;
}

/**
 * What the escalations context asks of ticketing, which implements it (like `NotifiedTicketDirectory`): the ticket an actor sees, and the synchronization of
 * the ticket with its escalations (ADR-0055 §5). Both changes run INSIDE the unit of work of the escalation, and both always write the ticket: two escalations
 * of the same ticket that open or close at once then conflict on it, and the loser runs again and sees the winner, so the escalation window of a ticket can
 * never be left open or closed by mistake (and a move to SOLVED, which asks for open escalations, conflicts with them too: golden rule 6).
 */
export interface EscalatedTickets {
  /** The ticket, when the actor sees it as an agent of its product (ticketing's rule) or works triage and it is in triage; `None` otherwise or when it does not exist. */
  findFor(actor: ActorRef, ticketId: string): Promise<Option<EscalatedTicket>>;
  /** ADR-0191 §5: whether the data of the person of this ticket are frozen; asked of the ticket an escalation was opened from, whoever the actor is. */
  isFrozen(ticketId: string): Promise<boolean>;
  /**
   * An escalation of the ticket opened. `opensWindow`: the ticket had no open escalation, so its window opens (ADR-0053 §4), keyed `windowKey`: the ticket
   * moves to the status with the INTERNAL_REVIEW role as the system and the escalation notice of that window is scheduled. Otherwise nothing moves.
   */
  escalationOpened(change: { readonly ticketId: string; readonly windowKey: string; readonly opensWindow: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
  /**
   * An escalation of the ticket closed. `closesWindow`: it was the last open one, so the ticket leaves internal review as the system: to the status with the
   * PENDING_COMMUNICATION role when `anyResolved` (an escalation of that window was resolved), else to the one with the REOPEN role. Otherwise nothing moves.
   */
  escalationClosed(change: { readonly ticketId: string; readonly closesWindow: boolean; readonly anyResolved: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
}
