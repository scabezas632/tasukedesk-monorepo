import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** A ticket as the administration of the rules names it: what its list shows, and nothing of the customer. */
export interface AutomationTicketSummary {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly productId: string;
  /** ADR-0191 §5: its data are frozen, and the subject is withheld from who asks. */
  readonly contentWithheld?: true;
}

/**
 * The tickets an agent reads, by name (ADR-0148 §2): the history of a rule and its trial say which ticket they speak of. Implemented by ticketing, with its own
 * access rules: a ticket the agent does not read is left out, as one that does not exist.
 */
export interface AutomationTicketDirectory {
  /** The tickets with these ids the actor reads, by id; the others are left out. */
  readableOf(actor: ActorRef, ticketIds: readonly string[]): Promise<ReadonlyMap<string, AutomationTicketSummary>>;
  /** The ticket with the number a person typed (`IBU-1042`, in any case), when the actor reads it. */
  readableByNumber(actor: ActorRef, number: string): Promise<Option<AutomationTicketSummary>>;
}
