import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { CustomerCompanyLinkNotAllowedError, InvalidTicketDataError, LinkedCompanyNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';

export interface LinkCustomerCompanyCommand {
  readonly actor: ActorRef;
  /** The product of the ticket the admin acts from: the contacts context checks the admin's role in it and that the product knows the contact. */
  readonly productId: string;
  readonly contactId: string;
  /** `null` unlinks. */
  readonly companyId: string | null;
  readonly correlationId?: string | undefined;
}

/** `TicketNotModifiableError`: the data of the customer are frozen (ADR-0191 §5). */
export type LinkCustomerCompanyError = CustomerCompanyLinkNotAllowedError | LinkedCompanyNotFoundError | InvalidTicketDataError | TicketNotModifiableError | ConcurrencyError;

/**
 * What the ticketing context asks of the contacts context (ADR-0032, ADR-0041): link the contact to a company, or unlink it. The contacts context implements it with its own
 * `LinkContactToCompany` use case, so the invariants of the contact (and its audit) stay there, and translates its errors so that ticketing never sees the contacts domain. It joins the
 * unit of work it is called in: the link and the snapshots of the tickets commit together or not at all.
 */
export interface ContactCompanyLinker {
  link(command: LinkCustomerCompanyCommand): Promise<Result<void, LinkCustomerCompanyError>>;
}
