import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ContactCompanyLinker, LinkCustomerCompanyCommand, LinkCustomerCompanyError } from '../../ticketing/application/ports/contact-company.linker.js';
import { CustomerCompanyLinkNotAllowedError, InvalidTicketDataError, LinkedCompanyNotFoundError, TicketNotModifiableError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinkContactToCompany } from '../application/link-contact-to-company.js';
import { CompanyNotFoundError } from '../domain/company.errors.js';
import { ContactCompanyChangeReason } from '../domain/contact.js';
import { ContactAdministrationNotAllowedError, ContactAlreadyExistsError, ContactFrozenError, ContactNotFoundError, InvalidContactDataError } from '../domain/contact.errors.js';

/**
 * What the contacts context offers ticketing (ADR-0032, ADR-0041), as the port of `ticketing` asks for it: link the contact of a ticket to a company, or unlink it. It is the
 * `LinkContactToCompany` use case (so the contact's invariants and its audit stay in this context) with its errors translated, so that ticketing never imports the contacts domain. It
 * joins the unit of work it is called in. A contact that is gone is not translated: the ticket the admin acts from proves it exists, so that is a fault, not an outcome.
 */
export class ContactsCompanyLinker implements ContactCompanyLinker {
  constructor(private readonly linkContact: LinkContactToCompany) {}

  async link(command: LinkCustomerCompanyCommand): Promise<Result<void, LinkCustomerCompanyError>> {
    const linked = await this.linkContact.execute({
      actor: command.actor,
      productId: command.productId,
      contactId: command.contactId,
      companyId: command.companyId,
      reason: ContactCompanyChangeReason.TICKET_LINK, // ADR-0092 §1: the link made from a ticket (ADR-0041)
      ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }),
    });
    if (linked.isOk()) return Ok(undefined);
    const error = linked.unwrapErr();
    if (error instanceof ContactAdministrationNotAllowedError) return Err(new CustomerCompanyLinkNotAllowedError());
    if (error instanceof CompanyNotFoundError) return Err(new LinkedCompanyNotFoundError());
    if (error instanceof InvalidContactDataError) return Err(new InvalidTicketDataError('companyId'));
    if (error instanceof ContactFrozenError) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5: also from an open ticket of theirs that goes on
    if (error instanceof ConcurrencyError) return Err(error);
    if (error instanceof ContactAlreadyExistsError) return Err(new ConcurrencyError('Contact', command.contactId)); // a lost race the caller may retry
    const unmapped: ContactNotFoundError = error; // `error` is only a ContactNotFoundError here: a new error of the use case stops compiling
    throw new Error(`The contacts company linker does not map ${(unmapped as DomainError).name}`, { cause: unmapped });
  }
}
