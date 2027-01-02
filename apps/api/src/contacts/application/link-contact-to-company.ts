import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyNotFoundError } from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import { ContactCompanyChangeReason } from '../domain/contact.js';
import { ContactFrozenError, ContactNotFoundError } from '../domain/contact.errors.js';
import type { ContactAdministrationNotAllowedError, ContactAlreadyExistsError, InvalidContactDataError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import type { ContactAdministrationPolicy } from './contact-administration.policy.js';
import type { ContactTicketPresenceReader } from './ports/contact-ticket-presence.reader.js';
import { loadCompany } from './load-company.js';
import { loadContact } from './load-contact.js';

export interface LinkContactToCompanyCommand {
  readonly actor: ActorRef;
  /** The product on whose behalf the admin acts: the contact has to be known in it. */
  readonly productId: string;
  readonly contactId: string;
  /** `null` unlinks. */
  readonly companyId: string | null;
  /** ADR-0092 §1: the route of the change, recorded on the event. The contact route by default; ticketing's linker says `TICKET_LINK` (ADR-0041). */
  readonly reason?: LinkContactToCompanyReason;
  readonly correlationId?: string;
}

/** The routes that reach this use case (ADR-0092 §1). */
export type LinkContactToCompanyReason = typeof ContactCompanyChangeReason.CONTACT_LINK | typeof ContactCompanyChangeReason.TICKET_LINK;

export type LinkContactToCompanyError =
  | ContactAdministrationNotAllowedError | ContactNotFoundError | ContactFrozenError | CompanyNotFoundError | InvalidContactDataError | ContactAlreadyExistsError | ConcurrencyError;

/**
 * Step 4 of the chain, "linkable later" (docs/03): the PRODUCT_ADMIN of a product that knows the contact links it to a
 * company, or unlinks it. Docs/04 does not say who may, so the narrowest rule that works applies (ADR-0032): here a
 * product knows a contact once a token of it identified them or they have a ticket in it. An article they opened puts
 * them in its directory (ADR-0170 §10) and is not enough. The policy answers before anything is read, and a contact the
 * product does not know is "not found", so an admin learns nothing about the contacts of other products.
 */
export class LinkContactToCompany {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly companies: CompanyRepository,
    private readonly policy: ContactAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** A product also knows a contact that has a ticket in it (ADR-0032, updated). */
    private readonly presence: ContactTicketPresenceReader,
  ) {}

  async execute(command: LinkContactToCompanyCommand): Promise<Result<void, LinkContactToCompanyError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, LinkContactToCompanyError>> => {
      const loaded = await loadContact(this.contacts, command.contactId);
      if (loaded.isErr()) return loaded;
      const contact = loaded.unwrap();
      // Known by a token of the product, or by a ticket in it (asked only when the token did not settle it).
      if (!contact.isKnownIn(productId) && !(await this.presence.hasTicketIn(contact.id, productId))) return Err(new ContactNotFoundError(contact.id));
      if (contact.frozen) return Err(new ContactFrozenError());
      let companyId: string | null = null;
      if (command.companyId !== null) {
        const company = await loadCompany(this.companies, command.companyId);
        if (company.isErr()) return company;
        companyId = company.unwrap().id;
      }
      const changed = contact.changeCompany(companyId, command.reason ?? ContactCompanyChangeReason.CONTACT_LINK, ctx);
      if (changed.isErr()) return changed;
      if (contact.peekEvents().length === 0) return Ok(undefined);
      return this.contacts.save(contact);
    });
  }
}
