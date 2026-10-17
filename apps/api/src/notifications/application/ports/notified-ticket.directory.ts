import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** What a notice needs of a ticket: its number and product, and who has it now. Never its subject, its contact or a message. */
export interface NotifiedTicket {
  readonly id: string;
  readonly number: string;
  /** `null` for a ticket in triage (ADR-0018): it has no product yet. */
  readonly productId: string | null;
  /** The help desk that owns it (ADR-0025); `null` in triage. Whose supervisors hear of its SLA when nobody has it (ADR-0058 §5). */
  readonly ownerTeamId: string | null;
  readonly assigneeId: string | null;
}

/**
 * What the notifications context asks of ticketing (a port ticketing implements, like `TeamTicketOwnershipReader`): it never reads the tickets store itself.
 * `visibleTo` is the reading rule of `TicketAccessPolicy.readerOf` for an agent (ADR-0063), decided by ticketing, so a notice is hidden exactly when its ticket is.
 */
export interface NotifiedTicketDirectory {
  /** `None` for a ticket that does not exist and for a value that is not an id. */
  find(ticketId: string): Promise<Option<NotifiedTicket>>;
  /** Of `ticketIds`, the ones `actor` may see now (a role in the product and the owner team, or SUPERVISOR and above). */
  visibleTo(actor: Extract<ActorRef, { type: 'AGENT' }>, ticketIds: readonly string[]): Promise<ReadonlySet<string>>;
}
