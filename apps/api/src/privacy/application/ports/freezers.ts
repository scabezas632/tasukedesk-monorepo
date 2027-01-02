import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/**
 * Implemented by the ticketing context (ADR-0191 §5): the mark that each ticket of a frozen person carries. It joins the unit of work it is called in, leaves an erased ticket as
 * it is, and said again changes nothing.
 */
export interface TicketFreezer {
  /** From now on only the officer reads them and nobody acts on them, whatever state they are in. One that was frozen keeps its day. */
  freeze(ticketIds: readonly string[], at: Date): Promise<void>;
  /** The open ones go on, also one that was frozen, and are frozen when they end. One that ended meanwhile is frozen now. */
  goOn(ticketIds: readonly string[], at: Date): Promise<void>;
  /** As `goOn`, only for the ones that carry no mark at all. */
  freezeMissing(ticketIds: readonly string[], at: Date): Promise<void>;
  /** As if they had never been frozen. */
  unfreeze(ticketIds: readonly string[]): Promise<void>;
}

/** Implemented by the contacts context (ADR-0191 §5). It joins the unit of work it is called in. */
export interface ContactFreezer {
  /** One that does not exist any more is passed over. */
  freezeContacts(contactIds: readonly string[], ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
  /** `false` when it was not frozen, or does not exist. */
  unfreezeContact(contactId: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>>;
}
