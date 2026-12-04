import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** What a notice needs of a ticket: its number and product, who has it now, and the ids of its contact and company. Never its subject, a name, an address or a message. */
export interface NotifiedTicket {
  readonly id: string;
  readonly number: string;
  /** `null` for a ticket in triage (ADR-0018): it has no product yet. */
  readonly productId: string | null;
  /** The help desk that owns it (ADR-0025); `null` in triage. Whose supervisors hear of its SLA when nobody has it (ADR-0058 §5). */
  readonly ownerTeamId: string | null;
  readonly assigneeId: string | null;
  /**
   * ADR-0140 §2: the contact of the ticket and the company the ticket has NOW (the one of its snapshot, `null` without one): the ids whose followers a new ticket
   * tells. Never a name or an address. Optional only so a directory built before it (a test double) still answers; the ticketing adapter always sets both.
   */
  readonly contactId?: string | null;
  readonly companyId?: string | null;
  /**
   * ADR-0140 §4: when each customer SLA clock of the ticket is (or was) due (ADR-0058 §5), `null` for a clock without a due instant (paused, met, stopped, or none):
   * what the Slack direct message of an SLA notice says. Optional for the same reason as `contactId`; the ticketing adapter always sets it.
   */
  readonly slaDueAt?: { readonly FIRST_RESPONSE: Date | null; readonly RESOLUTION: Date | null };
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
