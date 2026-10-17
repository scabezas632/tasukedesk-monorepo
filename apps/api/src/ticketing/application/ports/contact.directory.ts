import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { BounceCode } from '../../domain/message.js';
import type { TicketContactSnapshot } from '../../domain/ticket.js';
import type { InvalidTicketDataError, RequesterConflictError } from '../../domain/ticketing.errors.js';

/** Who an API caller says it is opening the ticket for. PERSONAL DATA: it only reaches the contacts context. */
export interface RequesterClaims {
  readonly email: string;
  readonly displayName?: string;
}

/** ADR-0061 §8: a reply to the contact's current address bounced: when, and why. Never the address: what an agent's view may carry. */
export interface ContactAddressBounce {
  readonly bouncedAt: Date;
  readonly code: BounceCode;
}

export type ResolveRequesterError = InvalidTicketDataError | RequesterConflictError | ConcurrencyError;

/**
 * What the ticketing context asks of the contacts context (docs/03, ADR-0032): the contact an API caller names, found or
 * created by the `ContactResolver` chain, and what a ticket remembers of a contact. The contacts context implements it and
 * translates its own errors: an address a contact cannot be made of is invalid ticket data, and a resolution that kept losing a
 * race is a conflict the caller may retry. A caller on a customer channel needs no resolution: the guard already did it.
 *
 * `resolve` runs its own unit of work (the second pass of a lost race needs to be the outermost one, ADR-0032), so it is called
 * BEFORE the ticket's transaction, never inside it.
 */
export interface ContactDirectory {
  /**
   * The API and the e-mail channel (ADR-0032, steps 2 to 4): an address and, when the caller gave one, a name. Only the claims of a signed token update a contact, so
   * this one never does. `senderAuthenticated`: an e-mail whose From was authenticated, which clears a bounced-address flag of that address (ADR-0061 §8).
   */
  resolve(command: { readonly actor: ActorRef; readonly requester: RequesterClaims; readonly senderAuthenticated?: boolean; readonly correlationId?: string | undefined }): Promise<Result<{ contactId: string }, ResolveRequesterError>>;
  /** What the ticket keeps of the contact when it is opened; `None` for a contact that does not exist. */
  snapshotOf(contactId: string): Promise<Option<TicketContactSnapshot>>;
  /** The bounced-address flag of the contact (ADR-0061 §8), for the ticket detail; `None` without one, for a contact that does not exist and for a value that is not an id. */
  addressBounceOf(contactId: string): Promise<Option<ContactAddressBounce>>;
}
